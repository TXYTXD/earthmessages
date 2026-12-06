-- Umail: email for UMS. Everyone can claim one address, name@umsmessages.net.
--
-- Mail is stored mailbox-style: each person owns their own copy of every
-- message they sent or received, so reading, starring and deleting only
-- ever touch your own copy. Nobody inserts rows directly; sending goes
-- through umail_send(), which delivers to UMS addresses on the spot and
-- leaves outside addresses for the umail-send edge function.
--
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS public.umail_addresses (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  local_part text NOT NULL UNIQUE CHECK (local_part ~ '^[a-z0-9]([a-z0-9._-]{1,28})[a-z0-9]$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.umail_addresses ENABLE ROW LEVEL SECURITY;

-- Addresses are meant to be shared, like a username.
DROP POLICY IF EXISTS "Anyone signed in can look up addresses" ON public.umail_addresses;
CREATE POLICY "Anyone signed in can look up addresses" ON public.umail_addresses
  FOR SELECT TO authenticated USING (true);

CREATE TABLE IF NOT EXISTS public.umail_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  folder text NOT NULL CHECK (folder IN ('inbox', 'sent')),
  from_address text NOT NULL,
  from_name text,
  to_addresses text[] NOT NULL,
  subject text NOT NULL DEFAULT '' CHECK (char_length(subject) <= 200),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 20000),
  is_read boolean NOT NULL DEFAULT false,
  is_starred boolean NOT NULL DEFAULT false,
  in_trash boolean NOT NULL DEFAULT false,
  -- For mail going outside UMS: queued until the edge function sends it
  external_status text CHECK (external_status IN ('queued', 'sent', 'failed', 'not_configured')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS umail_messages_owner_idx ON public.umail_messages (owner_id, created_at DESC);

ALTER TABLE public.umail_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Read your own mail" ON public.umail_messages;
CREATE POLICY "Read your own mail" ON public.umail_messages
  FOR SELECT USING (auth.uid() = owner_id);
DROP POLICY IF EXISTS "Change your own mail" ON public.umail_messages;
CREATE POLICY "Change your own mail" ON public.umail_messages
  FOR UPDATE USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);
DROP POLICY IF EXISTS "Delete your own mail" ON public.umail_messages;
CREATE POLICY "Delete your own mail" ON public.umail_messages
  FOR DELETE USING (auth.uid() = owner_id);

-- Only the flags may be changed by hand. What a message says, and who it
-- was from, are fixed once it arrives.
REVOKE UPDATE ON public.umail_messages FROM authenticated;
GRANT UPDATE (is_read, is_starred, in_trash) ON public.umail_messages TO authenticated;

-- ---------------------------------------------------------------- claiming
CREATE OR REPLACE FUNCTION public.umail_claim_address(p_local text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _local text := lower(btrim(p_local));
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'You need to be signed in';
  END IF;
  IF EXISTS (SELECT 1 FROM public.umail_addresses WHERE user_id = _uid) THEN
    RAISE EXCEPTION 'You already have a Umail address';
  END IF;
  IF _local !~ '^[a-z0-9]([a-z0-9._-]{1,28})[a-z0-9]$' OR _local ~ '\.\.' THEN
    RAISE EXCEPTION 'Use 3 to 30 letters, numbers, dots, dashes or underscores';
  END IF;
  -- Names that would let someone pretend to be UMS itself
  IF _local = ANY (ARRAY[
    'admin', 'administrator', 'root', 'postmaster', 'hostmaster', 'webmaster', 'abuse',
    'security', 'support', 'help', 'info', 'contact', 'noreply', 'no-reply', 'mailer-daemon',
    'ums', 'umail', 'umsmessages', 'team', 'staff', 'official', 'news', 'billing', 'privacy'
  ]) THEN
    RAISE EXCEPTION 'That address is reserved';
  END IF;
  IF EXISTS (SELECT 1 FROM public.umail_addresses WHERE local_part = _local) THEN
    RAISE EXCEPTION 'That address is taken';
  END IF;

  INSERT INTO public.umail_addresses (user_id, local_part) VALUES (_uid, _local);
  RETURN _local || '@umsmessages.net';
END;
$$;

-- ----------------------------------------------------------------- sending
CREATE OR REPLACE FUNCTION public.umail_send(p_to text[], p_subject text, p_body text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _from text;
  _name text;
  _to text[] := '{}';
  _addr text;
  _local text;
  _rcpt uuid;
  _external text[] := '{}';
  _sent_id uuid;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'You need to be signed in';
  END IF;

  SELECT local_part || '@umsmessages.net' INTO _from FROM public.umail_addresses WHERE user_id = _uid;
  IF _from IS NULL THEN
    RAISE EXCEPTION 'Choose your Umail address first';
  END IF;
  SELECT display_name INTO _name FROM public.profiles WHERE user_id = _uid LIMIT 1;

  -- Clean the recipient list: trimmed, lower case, no repeats
  FOREACH _addr IN ARRAY COALESCE(p_to, '{}') LOOP
    _addr := lower(btrim(_addr));
    CONTINUE WHEN _addr = '' OR _addr = ANY (_to);
    IF _addr !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' THEN
      RAISE EXCEPTION '"%" is not an email address', _addr;
    END IF;
    _to := _to || _addr;
  END LOOP;
  IF array_length(_to, 1) IS NULL THEN
    RAISE EXCEPTION 'Add someone to send it to';
  END IF;
  IF array_length(_to, 1) > 20 THEN
    RAISE EXCEPTION 'You can send to 20 people at most';
  END IF;
  IF char_length(COALESCE(p_subject, '')) > 200 OR char_length(COALESCE(p_body, '')) > 20000 THEN
    RAISE EXCEPTION 'That email is too long';
  END IF;
  IF btrim(COALESCE(p_subject, '')) = '' AND btrim(COALESCE(p_body, '')) = '' THEN
    RAISE EXCEPTION 'Write something first';
  END IF;

  -- A brake on spam: 60 emails an hour is plenty for a person
  IF (SELECT count(*) FROM public.umail_messages
      WHERE owner_id = _uid AND folder = 'sent' AND created_at > now() - interval '1 hour') >= 60 THEN
    RAISE EXCEPTION 'You have sent a lot of email this hour. Try again later';
  END IF;

  -- Every UMS address must exist before anything is sent, so a typo is
  -- caught instead of half the email going out.
  FOREACH _addr IN ARRAY _to LOOP
    IF _addr LIKE '%@umsmessages.net' THEN
      _local := split_part(_addr, '@', 1);
      IF NOT EXISTS (SELECT 1 FROM public.umail_addresses WHERE local_part = _local) THEN
        RAISE EXCEPTION 'There is no Umail address %', _addr;
      END IF;
    ELSE
      _external := _external || _addr;
    END IF;
  END LOOP;

  INSERT INTO public.umail_messages
    (owner_id, folder, from_address, from_name, to_addresses, subject, body, is_read, external_status)
  VALUES
    (_uid, 'sent', _from, _name, _to, btrim(COALESCE(p_subject, '')), COALESCE(p_body, ''), true,
     CASE WHEN array_length(_external, 1) IS NULL THEN NULL ELSE 'queued' END)
  RETURNING id INTO _sent_id;

  FOREACH _addr IN ARRAY _to LOOP
    CONTINUE WHEN _addr NOT LIKE '%@umsmessages.net';
    SELECT user_id INTO _rcpt FROM public.umail_addresses WHERE local_part = split_part(_addr, '@', 1);
    INSERT INTO public.umail_messages
      (owner_id, folder, from_address, from_name, to_addresses, subject, body)
    VALUES
      (_rcpt, 'inbox', _from, _name, _to, btrim(COALESCE(p_subject, '')), COALESCE(p_body, ''));
  END LOOP;

  RETURN jsonb_build_object('id', _sent_id, 'external', to_jsonb(_external));
END;
$$;

REVOKE ALL ON FUNCTION public.umail_claim_address(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.umail_send(text[], text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.umail_claim_address(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.umail_send(text[], text, text) TO authenticated;

-- New mail shows up without a refresh
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.umail_messages;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

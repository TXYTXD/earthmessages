-- News is now written only as part of shipping an update: each update adds
-- its post to src/content/updates.ts and it appears when the site deploys.
-- Nobody can post, edit or delete news from inside the app any more.
--
-- Safe to run more than once, and on a database that never had the earlier
-- news migration applied (this is the version run by hand in production).

ALTER TABLE public.news_posts
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'update',
  ADD COLUMN IF NOT EXISTS emoji text NOT NULL DEFAULT '📣',
  ADD COLUMN IF NOT EXISTS kids_ok boolean NOT NULL DEFAULT true;

DROP POLICY IF EXISTS "Verified users can publish news" ON public.news_posts;
DROP POLICY IF EXISTS "Authors can edit their news" ON public.news_posts;
DROP POLICY IF EXISTS "Authors can remove their news" ON public.news_posts;

-- Reactions on update-log posts are stored against the post's key, since
-- those posts are not rows in news_posts.
CREATE TABLE IF NOT EXISTS public.news_reactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid REFERENCES public.news_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  emoji text NOT NULL CHECK (emoji IN ('👍', '❤️', '😂', '🎉', '😮')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id, user_id, emoji)
);
ALTER TABLE public.news_reactions ALTER COLUMN post_id DROP NOT NULL;
ALTER TABLE public.news_reactions ADD COLUMN IF NOT EXISTS post_key text
  CHECK (post_key IS NULL OR post_key ~ '^[a-z0-9-]{1,80}$');
ALTER TABLE public.news_reactions DROP CONSTRAINT IF EXISTS news_reactions_one_target;
ALTER TABLE public.news_reactions
  ADD CONSTRAINT news_reactions_one_target CHECK ((post_id IS NULL) <> (post_key IS NULL));
CREATE UNIQUE INDEX IF NOT EXISTS news_reactions_key_unique
  ON public.news_reactions (post_key, user_id, emoji) WHERE post_key IS NOT NULL;

ALTER TABLE public.news_reactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Reactions are publicly readable" ON public.news_reactions;
CREATE POLICY "Reactions are publicly readable" ON public.news_reactions FOR SELECT USING (true);
DROP POLICY IF EXISTS "Signed-in users can react" ON public.news_reactions;
CREATE POLICY "Signed-in users can react" ON public.news_reactions FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can take back their reaction" ON public.news_reactions;
CREATE POLICY "Users can take back their reaction" ON public.news_reactions FOR DELETE USING (auth.uid() = user_id);

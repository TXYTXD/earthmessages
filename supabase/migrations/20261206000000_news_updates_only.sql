-- News is now written only as part of shipping an update: each update adds
-- its post to src/content/updates.ts and it appears when the site deploys.
-- Nobody can post, edit or delete news from inside the app any more.

DROP POLICY IF EXISTS "Verified users can publish news" ON public.news_posts;
DROP POLICY IF EXISTS "Authors can edit their news" ON public.news_posts;
DROP POLICY IF EXISTS "Authors can remove their news" ON public.news_posts;
-- Reading stays public, as before.

-- Reactions on update-log posts are stored against the post's key, since
-- those posts are not rows in news_posts.
ALTER TABLE public.news_reactions ALTER COLUMN post_id DROP NOT NULL;
ALTER TABLE public.news_reactions
  ADD COLUMN IF NOT EXISTS post_key text CHECK (post_key IS NULL OR post_key ~ '^[a-z0-9-]{1,80}$');
ALTER TABLE public.news_reactions
  ADD CONSTRAINT news_reactions_one_target CHECK ((post_id IS NULL) <> (post_key IS NULL));

CREATE UNIQUE INDEX IF NOT EXISTS news_reactions_key_unique
  ON public.news_reactions (post_key, user_id, emoji) WHERE post_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS news_reactions_key_idx
  ON public.news_reactions (post_key) WHERE post_key IS NOT NULL;

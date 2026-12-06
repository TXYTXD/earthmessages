# UMS Messages

## News is written only by shipping updates

Nobody can post news from inside the app. Every change that ships something people will notice
must add a post at the TOP of `src/content/updates.ts` in the same pull request.

- Write for everyone, kids included: short sentences, plain words, what changed, and what to tap to try it.
- Pick a `category` (update, fun, tip, safety) and one `emoji`. Set `kids_ok: false` only for grown-up topics such as billing.
- `key` is permanent once published, because reactions are stored against it.
- Pure fixes nobody would notice do not need a post.

## Secrets

Keys go only into Supabase → Edge Functions → Secrets. Never commit them; this repository is public.

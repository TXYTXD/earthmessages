# Setting up Umail

Umail works in three layers. Each one works without the next.

| Layer | What it does | What it needs |
|---|---|---|
| 1. Inside UMS | Mail between `@umsmessages.net` addresses | The migration `20261206010000_umail.sql` |
| 2. Sending out | Mail from Umail to Gmail, Outlook, … | A Resend account and key |
| 3. Receiving | Mail from Gmail, Outlook, … into Umail | Cloudflare Email Routing and a small worker |

## 1. Inside UMS

Run `supabase/migrations/20261206010000_umail.sql` in the Supabase SQL Editor (or `supabase db push`).
That is all. People can claim an address under **More → Umail** and email each other.

## 2. Sending to outside addresses

1. Make a free account at resend.com.
2. In Resend, add the domain `umsmessages.net`. Resend shows a few DNS records; add them wherever the domain's DNS is managed, then wait for Resend to say **Verified**.
3. In Resend, create an API key with permission to send.
4. In Supabase → Edge Functions → Secrets, add `RESEND_API_KEY` with that key. Never paste the key anywhere else.
5. Deploy the function: `supabase functions deploy umail-send`

Until this is done, mail to outside addresses is kept in **Sent** with a note saying outside email is not set up yet.
Resend's free plan sends 100 emails a day.

## 3. Receiving from outside addresses

This needs the domain's DNS to be on Cloudflare (free plan is fine).

1. In Supabase → Edge Functions → Secrets, add `UMAIL_INBOUND_SECRET`: a long random string you make up.
2. Deploy the function: `supabase functions deploy umail-inbound`
3. In Cloudflare, open the domain → **Email** → **Email Routing**, and turn it on. Cloudflare adds the MX records.
4. Create an Email Worker with the code below (in a project with `npm install postal-mime`).
   Add two variables to the worker: `UMAIL_INBOUND_URL` =
   `https://wamprxswumzvianzbhxh.supabase.co/functions/v1/umail-inbound`, and `UMAIL_INBOUND_SECRET` (as a secret) = the same string as step 1.
5. In Email Routing → **Routing rules**, set the **Catch-all** rule to **Send to a Worker** and pick this worker.

```js
import PostalMime from "postal-mime";

export default {
  async email(message, env) {
    const mail = await PostalMime.parse(message.raw);
    const resp = await fetch(env.UMAIL_INBOUND_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-umail-secret": env.UMAIL_INBOUND_SECRET },
      body: JSON.stringify({
        from: mail.from?.address || message.from,
        from_name: mail.from?.name || "",
        to: [message.to],
        subject: mail.subject || "",
        text: mail.text || "",
      }),
    });
    if (!resp.ok) message.setReject("Umail could not take this message right now");
  },
};
```

Only the plain-text part of incoming mail is kept. Attachments and HTML are dropped, so nothing in an email can run in the app.

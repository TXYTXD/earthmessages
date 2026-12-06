import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Umail, incoming: mail sent to a @umsmessages.net address from outside UMS
// (Gmail, Outlook, …) arrives here and is put in the right inbox.
//
// Something has to receive the mail for the domain and pass it on. The
// simplest free option is Cloudflare Email Routing with a small Email Worker;
// see docs/umail-setup.md. That worker POSTs JSON here:
//   { "from": "a@gmail.com", "from_name": "Ana", "to": ["bob@umsmessages.net"],
//     "subject": "...", "text": "..." }
// with the header x-umail-secret set to the UMAIL_INBOUND_SECRET secret.
// Anything without the right secret is refused.

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function env(name: string): string | undefined {
  const v = Deno.env.get(name)?.trim();
  return v ? v : undefined;
}

// Compare without leaking how much of the secret matched
function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const secret = env("UMAIL_INBOUND_SECRET");
  const given = req.headers.get("x-umail-secret") ?? "";
  if (!secret || !sameSecret(given, secret)) return json({ error: "Unauthorized" }, 401);

  try {
    const body = await req.json();
    const from = String(body?.from ?? "").trim().toLowerCase();
    if (!EMAIL.test(from)) return json({ error: "Bad sender" }, 400);
    const fromName = String(body?.from_name ?? "").replace(/[\r\n]/g, " ").slice(0, 80).trim() || null;
    const to = (Array.isArray(body?.to) ? body.to : [body?.to])
      .map((a: unknown) => String(a ?? "").trim().toLowerCase())
      .filter((a: string) => EMAIL.test(a))
      .slice(0, 20);
    const subject = String(body?.subject ?? "").slice(0, 200);
    const text = String(body?.text ?? "").slice(0, 20000);

    const admin = createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!);
    const locals = to.filter((a: string) => a.endsWith("@umsmessages.net")).map((a: string) => a.split("@")[0]);
    if (!locals.length) return json({ delivered: 0 });

    const { data: owners } = await admin.from("umail_addresses").select("user_id, local_part").in("local_part", locals);
    const rows = (owners ?? []).map((o) => ({
      owner_id: o.user_id,
      folder: "inbox",
      from_address: from,
      from_name: fromName,
      to_addresses: to,
      subject,
      body: text,
    }));
    if (rows.length) {
      const { error } = await admin.from("umail_messages").insert(rows);
      if (error) throw error;
    }
    return json({ delivered: rows.length });
  } catch (e) {
    console.error("umail-inbound error:", e);
    return json({ error: "Could not deliver" }, 500);
  }
});

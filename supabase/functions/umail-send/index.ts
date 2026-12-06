import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Umail, outgoing: delivers the outside-UMS part of a message that
// umail_send() already stored. Mail between UMS addresses never comes here.
//
// It sends through Resend (resend.com). Set RESEND_API_KEY in Supabase →
// Edge Functions → Secrets, and verify umsmessages.net in Resend so mail can
// be sent from it. Without the key, the message is marked not_configured
// and the app says outside email is not set up yet.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

function env(name: string): string | undefined {
  const v = Deno.env.get(name)?.trim();
  return v ? v : undefined;
}

const DOMAIN = "@umsmessages.net";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);
    const asUser = createClient(env("SUPABASE_URL")!, env("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await asUser.auth.getUser();
    if (userErr || !userData?.user) return json({ error: "Unauthorized" }, 401);

    const { message_id } = await req.json().catch(() => ({}));
    if (typeof message_id !== "string") return json({ error: "No message" }, 400);

    const admin = createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: msg } = await admin
      .from("umail_messages")
      .select("id, owner_id, folder, from_address, from_name, to_addresses, subject, body, external_status")
      .eq("id", message_id)
      .maybeSingle();

    // Only your own sent message, and only once
    if (!msg || msg.owner_id !== userData.user.id || msg.folder !== "sent") return json({ error: "Not found" }, 404);
    if (msg.external_status !== "queued") return json({ status: msg.external_status });

    const external = (msg.to_addresses as string[]).filter((a) => !a.endsWith(DOMAIN));
    const setStatus = (status: string) =>
      admin.from("umail_messages").update({ external_status: status }).eq("id", msg.id);

    const key = env("RESEND_API_KEY");
    if (!key) {
      await setStatus("not_configured");
      return json({ status: "not_configured" });
    }

    // Plain names only in the From line, so nobody can smuggle in headers
    const name = String(msg.from_name ?? "").replace(/["<>\r\n]/g, "").slice(0, 60).trim();
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: name ? `${name} via Umail <${msg.from_address}>` : `Umail <${msg.from_address}>`,
        to: external,
        reply_to: msg.from_address,
        subject: msg.subject || "(no subject)",
        text: `${msg.body}\n\n—\nSent with Umail from UMS Messages`,
      }),
    });

    if (!resp.ok) {
      console.error("Resend error:", resp.status, (await resp.text()).slice(0, 300));
      await setStatus("failed");
      return json({ status: "failed" });
    }
    await setStatus("sent");
    return json({ status: "sent" });
  } catch (e) {
    console.error("umail-send error:", e);
    return json({ error: "Could not send", detail: String(e).slice(0, 200) }, 500);
  }
});

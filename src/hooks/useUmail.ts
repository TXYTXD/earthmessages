import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

export const UMAIL_DOMAIN = "umsmessages.net";

export type UmailFolder = "inbox" | "starred" | "sent" | "trash";

export interface UmailMessage {
  id: string;
  folder: "inbox" | "sent";
  from_address: string;
  from_name: string | null;
  to_addresses: string[];
  subject: string;
  body: string;
  is_read: boolean;
  is_starred: boolean;
  in_trash: boolean;
  external_status: "queued" | "sent" | "failed" | "not_configured" | null;
  created_at: string;
}

// Umail's tables are newer than the generated types, so they are reached
// through an untyped handle rather than the typed client.
const table = () => supabase.from("umail_messages" as never) as any;

/** The message from a database error, without Postgres' prefixes. */
function cleanError(e: { message?: string } | null): string {
  return (e?.message ?? "Something went wrong").replace(/^.*?ERROR:\s*/i, "");
}

/** Has the outside part of a sent message delivered? Ask the edge function. */
async function deliverOutside(messageId: string): Promise<UmailMessage["external_status"]> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return "failed";
    const resp = await fetch(`${SUPABASE_URL}/functions/v1/umail-send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
        apikey: SUPABASE_PUBLISHABLE_KEY,
      },
      body: JSON.stringify({ message_id: messageId }),
    });
    const data = await resp.json().catch(() => ({}));
    // A function that is not deployed yet looks the same as one with no key
    if (resp.status === 404 && !data?.status) return "not_configured";
    return (data?.status as UmailMessage["external_status"]) ?? "failed";
  } catch {
    return "failed";
  }
}

export function useUmail() {
  const { user } = useAuth();
  const [address, setAddress] = useState<string | null>(null);
  const [messages, setMessages] = useState<UmailMessage[]>([]);
  const [loading, setLoading] = useState(true);
  /** false when the database has not had the Umail migration run yet */
  const [available, setAvailable] = useState(true);

  const refetch = useCallback(async () => {
    if (!user) return;
    const [{ data: addr, error: addrErr }, { data: rows }] = await Promise.all([
      (supabase.from("umail_addresses" as never) as any).select("local_part").eq("user_id", user.id).maybeSingle(),
      table().select("*").eq("owner_id", user.id).order("created_at", { ascending: false }).limit(300),
    ]);
    if (addrErr && /relation|does not exist|schema cache/i.test(addrErr.message ?? "")) {
      setAvailable(false);
      setLoading(false);
      return;
    }
    setAvailable(true);
    setAddress(addr?.local_part ? `${addr.local_part}@${UMAIL_DOMAIN}` : null);
    setMessages((rows as UmailMessage[] | null) ?? []);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  // New mail arrives without a refresh
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`umail-${user.id}`)
      .on(
        "postgres_changes" as never,
        { event: "*", schema: "public", table: "umail_messages", filter: `owner_id=eq.${user.id}` } as never,
        () => void refetch()
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, refetch]);

  const claim = useCallback(async (local: string): Promise<string | null> => {
    const { data, error } = await (supabase.rpc as any)("umail_claim_address", { p_local: local });
    if (error) return cleanError(error);
    setAddress(String(data));
    return null;
  }, []);

  /** Sends, and reports what happened to any outside addresses. */
  const send = useCallback(
    async (to: string[], subject: string, body: string): Promise<{ error?: string; outside?: UmailMessage["external_status"] }> => {
      const { data, error } = await (supabase.rpc as any)("umail_send", { p_to: to, p_subject: subject, p_body: body });
      if (error) return { error: cleanError(error) };
      await refetch();
      const external = Array.isArray(data?.external) ? data.external : [];
      if (!external.length || !data?.id) return {};
      const outside = await deliverOutside(String(data.id));
      await refetch();
      return { outside };
    },
    [refetch]
  );

  // Flags change on screen first; the server catches up.
  const patch = useCallback(async (id: string, change: Partial<Pick<UmailMessage, "is_read" | "is_starred" | "in_trash">>) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...change } : m)));
    const { error } = await table().update(change).eq("id", id);
    if (error) void refetch();
  }, [refetch]);

  const remove = useCallback(async (id: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== id));
    const { error } = await table().delete().eq("id", id);
    if (error) void refetch();
  }, [refetch]);

  const unread = useMemo(
    () => messages.filter((m) => m.folder === "inbox" && !m.is_read && !m.in_trash).length,
    [messages]
  );

  return { address, messages, loading, available, unread, refetch, claim, send, patch, remove };
}

/** Just the dot for the menu: is there unread mail? */
export function useUmailUnread(): boolean {
  const { user } = useAuth();
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const check = async () => {
      const { count, error } = await table()
        .select("id", { count: "exact", head: true })
        .eq("owner_id", user.id)
        .eq("folder", "inbox")
        .eq("is_read", false)
        .eq("in_trash", false);
      if (!cancelled && !error) setUnread((count ?? 0) > 0);
    };
    void check();
    const tick = setInterval(check, 60_000);
    return () => {
      cancelled = true;
      clearInterval(tick);
    };
  }, [user]);
  return unread;
}

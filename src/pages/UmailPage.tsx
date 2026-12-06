import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Mail, PenLine, Inbox, Star, Send, Trash2, Search, ArrowLeft, Reply, RotateCcw, Copy,
  Loader2, AtSign, ShieldCheck, Clock, CheckCheck, AlertCircle,
} from "lucide-react";
import { useUmail, UMAIL_DOMAIN, type UmailFolder, type UmailMessage } from "@/hooks/useUmail";
import { useIsSinglePane } from "@/hooks/use-mobile";
import { useT } from "@/contexts/LanguageContext";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { riseIn, stagger, springy, snappy } from "@/lib/motion";
import { cn } from "@/lib/utils";

const FOLDERS: { id: UmailFolder; icon: typeof Inbox; key: "umail.inbox" | "umail.starred" | "umail.sent" | "umail.trash" }[] = [
  { id: "inbox", icon: Inbox, key: "umail.inbox" },
  { id: "starred", icon: Star, key: "umail.starred" },
  { id: "sent", icon: Send, key: "umail.sent" },
  { id: "trash", icon: Trash2, key: "umail.trash" },
];

function inFolder(m: UmailMessage, f: UmailFolder): boolean {
  if (f === "trash") return m.in_trash;
  if (m.in_trash) return false;
  if (f === "starred") return m.is_starred;
  return m.folder === f;
}

function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString(undefined, {
    day: "numeric", month: "short", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
  });
}

/** The first letters of a name or address, for the round avatar. */
function initials(m: UmailMessage, mine: boolean): string {
  const who = mine ? m.to_addresses[0] ?? "?" : m.from_name || m.from_address;
  return who.replace(/@.*/, "").slice(0, 2).toUpperCase();
}

// A message sent outside UMS that never got an answer from the sending
// function (it is not deployed yet) is treated as "not switched on".
function outsideState(m: UmailMessage): UmailMessage["external_status"] {
  if (m.external_status === "queued" && Date.now() - new Date(m.created_at).getTime() > 120_000) return "not_configured";
  return m.external_status;
}

// --------------------------------------------------------------- setup
function ClaimAddress({ onClaim }: { onClaim: (local: string) => Promise<string | null> }) {
  const t = useT();
  const [local, setLocal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = local.toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 30);
  const ok = /^[a-z0-9]([a-z0-9._-]{1,28})[a-z0-9]$/.test(clean) && !clean.includes("..");

  const submit = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setError(await onClaim(clean));
    setBusy(false);
  };

  return (
    <div className="flex-1 flex items-center justify-center p-4 min-w-0">
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={springy}
        className="w-full max-w-md rounded-[28px] glass-tint glass-float p-6 sm:p-7 space-y-5"
      >
        <div className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto" style={{ background: "var(--messenger-gradient)" }}>
          <Mail className="w-8 h-8 text-white" />
        </div>
        <div className="text-center space-y-1.5">
          <h1 className="text-[24px] font-bold tracking-tight">{t("umail.pickTitle")}</h1>
          <p className="text-[14px] text-muted-foreground leading-relaxed">{t("umail.pickBody")}</p>
        </div>
        <div>
          <div className="flex items-center rounded-2xl glass-inset focus-within:ring-2 focus-within:ring-primary/30 min-w-0">
            <AtSign className="w-[18px] h-[18px] text-muted-foreground ml-3.5 flex-shrink-0" />
            <input
              value={clean}
              onChange={(e) => { setLocal(e.target.value); setError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") void submit(); }}
              placeholder="yourname"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="flex-1 min-w-0 h-12 bg-transparent px-2 text-[16px] font-semibold outline-none"
            />
            <span className="pr-3.5 text-[14px] text-muted-foreground flex-shrink-0">@{UMAIL_DOMAIN}</span>
          </div>
          <p className={cn("text-[12px] mt-1.5 px-1", error ? "text-destructive font-medium" : "text-muted-foreground")}>
            {error ?? t("umail.pickHint")}
          </p>
        </div>
        <Button onClick={() => void submit()} disabled={!ok || busy} className="w-full h-12 rounded-2xl text-[15px] font-semibold gap-2">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
          {t("umail.claim")}
        </Button>
      </motion.div>
    </div>
  );
}

// ------------------------------------------------------------- compose
interface Draft { to: string; subject: string; body: string }

function ComposeDialog({ open, initial, onClose, onSend }: {
  open: boolean;
  initial: Draft;
  onClose: () => void;
  onSend: (d: Draft) => Promise<boolean>;
}) {
  const t = useT();
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setD(initial); }, [open, initial]);

  const send = async () => {
    setBusy(true);
    const ok = await onSend(d);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-[600px] w-[calc(100%-1.5rem)] rounded-[26px] p-5 sm:p-6 max-h-[calc(100dvh-1.5rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-[20px] font-bold flex items-center gap-2">
            <PenLine className="w-5 h-5 text-primary" /> {t("umail.compose")}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-2.5 min-w-0">
          <label className="flex items-center gap-2 rounded-2xl glass-inset px-3.5 min-w-0">
            <span className="text-[13px] font-semibold text-muted-foreground w-14 flex-shrink-0">{t("umail.to")}</span>
            <input
              value={d.to}
              onChange={(e) => setD({ ...d, to: e.target.value })}
              placeholder={t("umail.toPlaceholder")}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              inputMode="email"
              className="flex-1 min-w-0 h-11 bg-transparent text-[16px] outline-none"
            />
          </label>
          <label className="flex items-center gap-2 rounded-2xl glass-inset px-3.5 min-w-0">
            <span className="text-[13px] font-semibold text-muted-foreground w-14 flex-shrink-0">{t("umail.subject")}</span>
            <input
              value={d.subject}
              maxLength={200}
              onChange={(e) => setD({ ...d, subject: e.target.value })}
              className="flex-1 min-w-0 h-11 bg-transparent text-[16px] font-semibold outline-none"
            />
          </label>
          <Textarea
            value={d.body}
            maxLength={20000}
            rows={10}
            onChange={(e) => setD({ ...d, body: e.target.value })}
            placeholder={t("umail.body")}
            className="rounded-2xl text-[16px] leading-relaxed px-4 py-3 resize-y min-h-[200px]"
          />
          <p className="text-[12px] text-muted-foreground flex items-start gap-1.5 px-1">
            <ShieldCheck className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-success" /> {t("umail.safety")}
          </p>
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="ghost" className="rounded-full h-11" onClick={onClose} disabled={busy}>{t("umail.discard")}</Button>
          <Button
            className="rounded-full h-11 px-6 font-semibold gap-2"
            onClick={() => void send()}
            disabled={busy || !d.to.trim() || (!d.subject.trim() && !d.body.trim())}
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {t("umail.send")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// --------------------------------------------------------------- reader
function Reader({ m, address, onBack, onReply, onStar, onTrash, onRestore, onDelete }: {
  m: UmailMessage;
  address: string;
  onBack?: () => void;
  onReply: () => void;
  onStar: () => void;
  onTrash: () => void;
  onRestore: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const mine = m.folder === "sent";
  const outside = outsideState(m);
  const iconBtn = "w-10 h-10 rounded-full press flex items-center justify-center text-muted-foreground flex-shrink-0 tap-pad";

  return (
    <motion.article
      key={m.id}
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      transition={springy}
      className="flex-1 min-w-0 min-h-0 flex flex-col rounded-[28px] glass-tint glass-float overflow-hidden"
    >
      <div className="flex items-center gap-1 px-2.5 py-2 border-b border-border/50">
        {onBack && (
          <button type="button" onClick={onBack} aria-label={t("umail.back")} className={iconBtn}>
            <ArrowLeft className="w-5 h-5 rtl:-scale-x-100" />
          </button>
        )}
        <span className="flex-1" />
        {!m.in_trash && (
          <button type="button" onClick={onReply} aria-label={t("umail.reply")} title={t("umail.reply")} className={iconBtn}>
            <Reply className="w-[18px] h-[18px]" />
          </button>
        )}
        <button type="button" onClick={onStar} aria-label={m.is_starred ? t("umail.unstar") : t("umail.star")} title={m.is_starred ? t("umail.unstar") : t("umail.star")} className={iconBtn}>
          <Star className={cn("w-[18px] h-[18px]", m.is_starred && "fill-amber-400 text-amber-400")} />
        </button>
        {m.in_trash ? (
          <>
            <button type="button" onClick={onRestore} aria-label={t("umail.restore")} title={t("umail.restore")} className={iconBtn}>
              <RotateCcw className="w-[18px] h-[18px]" />
            </button>
            <button type="button" onClick={onDelete} aria-label={t("umail.deleteForever")} title={t("umail.deleteForever")} className={cn(iconBtn, "text-destructive")}>
              <Trash2 className="w-[18px] h-[18px]" />
            </button>
          </>
        ) : (
          <button type="button" onClick={onTrash} aria-label={t("umail.moveToTrash")} title={t("umail.moveToTrash")} className={iconBtn}>
            <Trash2 className="w-[18px] h-[18px]" />
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-4 sm:px-6 py-5">
        <h2 className="text-[22px] sm:text-[24px] font-bold leading-snug break-words">{m.subject || t("umail.noSubject")}</h2>
        <div className="flex items-start gap-3 mt-4 min-w-0">
          <div className="w-11 h-11 rounded-full bg-primary/15 text-primary flex items-center justify-center text-[14px] font-bold flex-shrink-0">
            {initials(m, false)}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-baseline gap-2 min-w-0">
              <p className="text-[15px] font-semibold truncate">{mine ? t("umail.me") : m.from_name || m.from_address}</p>
              <span className="text-[12px] text-muted-foreground flex-shrink-0 ms-auto">
                {new Date(m.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
              </span>
            </div>
            <p className="text-[12px] text-muted-foreground break-all">{m.from_address}</p>
            <p className="text-[12px] text-muted-foreground break-all mt-0.5">
              {t("umail.to")}: {m.to_addresses.map((a) => (a === address ? t("umail.me") : a)).join(", ")}
            </p>
          </div>
        </div>

        {mine && outside && (
          <p className={cn(
            "mt-4 text-[13px] rounded-2xl px-3.5 py-2.5 flex items-start gap-2",
            outside === "sent" ? "bg-success/10 text-success"
              : outside === "queued" ? "bg-accent/70 text-muted-foreground"
                : "bg-amber-500/12 text-amber-700 dark:text-amber-300"
          )}>
            {outside === "sent" ? <CheckCheck className="w-4 h-4 flex-shrink-0 mt-0.5" />
              : outside === "queued" ? <Clock className="w-4 h-4 flex-shrink-0 mt-0.5" />
                : <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />}
            <span>
              {outside === "sent" ? t("umail.outsideSent")
                : outside === "queued" ? t("umail.outsideQueued")
                  : outside === "failed" ? t("umail.outsideFailed")
                    : t("umail.outsideOff")}
            </span>
          </p>
        )}

        <div className="mt-5 text-[16px] leading-relaxed whitespace-pre-wrap break-words">{m.body}</div>
      </div>
    </motion.article>
  );
}

// ----------------------------------------------------------------- page
export default function UmailPage() {
  const t = useT();
  const singlePane = useIsSinglePane();
  const { address, messages, loading, available, unread, claim, send, patch, remove } = useUmail();
  const [folder, setFolder] = useState<UmailFolder>("inbox");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [composing, setComposing] = useState<Draft | null>(null);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return messages.filter((m) => inFolder(m, folder)).filter((m) =>
      !q || [m.subject, m.body, m.from_address, m.from_name ?? "", ...m.to_addresses].some((x) => x.toLowerCase().includes(q))
    );
  }, [messages, folder, query]);

  const open = messages.find((m) => m.id === openId) ?? null;

  // Opening an email marks it read
  useEffect(() => {
    if (open && !open.is_read) void patch(open.id, { is_read: true });
  }, [open, patch]);

  const sendDraft = async (d: Draft): Promise<boolean> => {
    const to = d.to.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
    const r = await send(to, d.subject, d.body);
    if (r.error) {
      toast({ title: r.error, variant: "destructive" });
      return false;
    }
    toast({
      title: t("umail.sentToast"),
      description: r.outside === "not_configured" ? t("umail.outsideOff") : r.outside === "failed" ? t("umail.outsideFailed") : undefined,
    });
    return true;
  };

  const reply = (m: UmailMessage) => {
    const who = m.folder === "sent" ? m.to_addresses.filter((a) => a !== address).join(", ") : m.from_address;
    const quoted = m.body.split("\n").map((l) => `> ${l}`).join("\n");
    setComposing({
      to: who,
      subject: /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`,
      body: `\n\n${new Date(m.created_at).toLocaleString()} — ${m.from_name || m.from_address}:\n${quoted}`,
    });
  };

  const copyAddress = async () => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      toast({ title: t("umail.copied"), description: address });
    } catch {
      toast({ title: address });
    }
  };

  if (loading) {
    return <div className="flex-1 flex items-center justify-center"><Loader2 className="w-7 h-7 animate-spin text-primary" /></div>;
  }

  if (!available) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 text-center">
        <div className="max-w-sm space-y-2">
          <Mail className="w-10 h-10 text-primary mx-auto" />
          <h1 className="text-xl font-bold">Umail</h1>
          <p className="text-sm text-muted-foreground">Umail is almost ready. Check back soon!</p>
        </div>
      </div>
    );
  }

  if (!address) return <ClaimAddress onClaim={claim} />;

  const showList = !singlePane || !open;
  const showReader = !singlePane || !!open;

  return (
    <div className={cn("flex flex-1 h-full min-h-0 min-w-0", singlePane ? "flex-col" : "gap-3 p-3")}>
      {showList && (
        <motion.section
          initial={{ opacity: 0, x: -14 }}
          animate={{ opacity: 1, x: 0 }}
          transition={springy}
          className={cn(
            "flex flex-col min-h-0 min-w-0 overflow-x-clip",
            singlePane ? "flex-1 w-full max-w-[44rem] mx-auto" : "w-[340px] xl:w-[380px] flex-shrink-0 rounded-[28px] glass-tint glass-float overflow-hidden"
          )}
        >
          {/* Header */}
          <div className={singlePane ? "px-3.5 pt-3.5 pb-2" : "px-4 pt-4 pb-2"}>
            <div className={cn("space-y-2.5", singlePane && "rounded-[28px] glass-tint glass-float px-3.5 pt-3.5 pb-3")}>
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex-1 min-w-0">
                  <h1 className={cn("font-bold tracking-tight truncate", singlePane ? "text-[24px] sm:text-[28px]" : "text-[22px] xl:text-[24px]")}>
                    {t("umail.title")}
                  </h1>
                  <button
                    type="button"
                    onClick={() => void copyAddress()}
                    title={t("umail.copy")}
                    className="text-[12px] text-muted-foreground hover:text-foreground flex items-center gap-1 max-w-full min-w-0"
                  >
                    <span className="truncate">{address}</span>
                    <Copy className="w-3 h-3 flex-shrink-0" />
                  </button>
                </div>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  transition={snappy}
                  onClick={() => setComposing({ to: "", subject: "", body: "" })}
                  className="h-10 px-4 rounded-full bg-primary text-primary-foreground flex items-center gap-1.5 font-semibold text-[14px] flex-shrink-0 shadow-soft"
                >
                  <PenLine className="w-[18px] h-[18px]" />
                  <span>{t("umail.compose")}</span>
                </motion.button>
              </div>

              <div className="relative">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-muted-foreground pointer-events-none" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("umail.search")}
                  aria-label={t("umail.search")}
                  className="w-full h-11 pl-11 pr-4 glass-inset rounded-full text-[16px] outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              <div className="flex gap-1.5 overflow-x-auto scrollbar-none -mx-1 px-1">
                {FOLDERS.map((f) => {
                  const on = folder === f.id;
                  const Icon = f.icon;
                  return (
                    <motion.button
                      key={f.id}
                      type="button"
                      whileTap={{ scale: 0.94 }}
                      transition={snappy}
                      aria-pressed={on}
                      onClick={() => { setFolder(f.id); setOpenId(null); }}
                      className={cn(
                        "h-9 px-3 rounded-full text-[13px] font-semibold flex items-center gap-1.5 flex-shrink-0 whitespace-nowrap",
                        on ? "bg-primary text-primary-foreground" : "glass-inset text-foreground"
                      )}
                    >
                      <Icon className="w-4 h-4" />
                      {t(f.key)}
                      {f.id === "inbox" && unread > 0 && (
                        <span className={cn("min-w-5 h-5 px-1.5 rounded-full text-[11px] font-bold flex items-center justify-center",
                          on ? "bg-primary-foreground text-primary" : "bg-primary text-primary-foreground")}>
                          {unread}
                        </span>
                      )}
                    </motion.button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-2 pb-3">
            {list.length === 0 ? (
              <div className="text-center px-6 py-14">
                <div className="text-[44px] leading-none mb-3" aria-hidden="true">{folder === "inbox" ? "📭" : "🗂️"}</div>
                <p className="text-[14px] text-muted-foreground">{folder === "inbox" && !query ? t("umail.emptyInbox") : t("umail.empty")}</p>
              </div>
            ) : (
              <motion.div key={folder} variants={stagger(0.016)} initial="hidden" animate="show" className="space-y-0.5">
                <AnimatePresence initial={false}>
                  {list.map((m) => {
                    const mine = m.folder === "sent";
                    const bold = !m.is_read && !mine;
                    return (
                      <motion.button
                        key={m.id}
                        variants={riseIn}
                        type="button"
                        onClick={() => setOpenId(m.id)}
                        className={cn(
                          "w-full p-3 flex items-start gap-3 rounded-[20px] text-left press-soft min-w-0",
                          openId === m.id ? "bg-primary/12 ring-1 ring-primary/20" : "hover:bg-accent/50"
                        )}
                      >
                        <div className={cn("w-11 h-11 rounded-full flex items-center justify-center text-[13px] font-bold flex-shrink-0",
                          bold ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground")}>
                          {initials(m, mine)}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={cn("text-[15px] truncate", bold ? "font-bold" : "font-semibold")}>
                              {mine ? `${t("umail.to")}: ${m.to_addresses.join(", ")}` : m.from_name || m.from_address}
                            </span>
                            {m.is_starred && <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400 flex-shrink-0" />}
                            <span className="text-[12px] text-muted-foreground flex-shrink-0 ms-auto">{when(m.created_at)}</span>
                          </div>
                          <p className={cn("text-[14px] truncate", bold ? "text-foreground font-semibold" : "text-foreground/85")}>
                            {m.subject || t("umail.noSubject")}
                          </p>
                          <p className="text-[13px] text-muted-foreground truncate">{m.body.replace(/\s+/g, " ")}</p>
                        </div>
                        {bold && <span className="w-2.5 h-2.5 rounded-full bg-primary flex-shrink-0 mt-1.5" />}
                      </motion.button>
                    );
                  })}
                </AnimatePresence>
              </motion.div>
            )}
          </div>
        </motion.section>
      )}

      {showReader && (
        open ? (
          <div className={cn("flex flex-1 min-h-0 min-w-0", singlePane && "p-3 pt-3.5 w-full max-w-[48rem] mx-auto")}>
            <Reader
              m={open}
              address={address}
              onBack={singlePane ? () => setOpenId(null) : undefined}
              onReply={() => reply(open)}
              onStar={() => void patch(open.id, { is_starred: !open.is_starred })}
              onTrash={() => { void patch(open.id, { in_trash: true }); setOpenId(null); }}
              onRestore={() => void patch(open.id, { in_trash: false })}
              onDelete={() => { void remove(open.id); setOpenId(null); }}
            />
          </div>
        ) : (
          <motion.div
            variants={riseIn}
            initial="hidden"
            animate="show"
            className="flex-1 flex flex-col items-center justify-center text-center px-8 rounded-[28px] glass-tint glass-float"
          >
            <div className="w-20 h-20 rounded-full flex items-center justify-center mb-4 shadow-premium" style={{ background: "var(--messenger-gradient)" }}>
              <Mail className="w-10 h-10 text-white" />
            </div>
            <p className="text-[15px] text-muted-foreground max-w-xs">{t("umail.pickOne")}</p>
          </motion.div>
        )
      )}

      <ComposeDialog
        open={!!composing}
        initial={composing ?? { to: "", subject: "", body: "" }}
        onClose={() => setComposing(null)}
        onSend={sendDraft}
      />
    </div>
  );
}

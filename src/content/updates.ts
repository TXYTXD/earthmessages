import type { NewsCategory } from "@/hooks/useNews";

/**
 * The UMS update log. This is the only way news gets posted: nobody can
 * write news from inside the app. Every time an update ships, a new entry
 * goes at the TOP of this list in the same change, and it appears on the
 * News page as soon as the site deploys.
 *
 * Write for everyone, kids included: short sentences, plain words, what
 * changed and what to tap to try it. `key` never changes once published,
 * because reactions are stored against it.
 */
export interface UpdatePost {
  key: string;
  /** When it shipped, YYYY-MM-DD */
  date: string;
  title: string;
  content: string;
  category: NewsCategory;
  emoji: string;
  /** false only for news that is for grown-ups, such as billing */
  kids_ok: boolean;
}

export const UPDATES: UpdatePost[] = [
  {
    key: "2026-12-umail",
    date: "2026-12-06",
    title: "Say hello to Umail ✉️",
    content:
      "UMS now has its own email, called Umail!\n\nPick your own address, like yourname@umsmessages.net, and send emails to your friends on UMS. You get an Inbox, Sent, Starred and Trash, just like a real email app.\n\nTap More → Umail to choose your address.",
    category: "update",
    emoji: "✉️",
    kids_ok: true,
  },
  {
    key: "2026-11-forgot-pin",
    date: "2026-11-14",
    title: "Forgot your PIN? No problem",
    content:
      "If you forget your PIN, tap \"Forgot PIN?\" on the PIN screen. We'll email you a link, and you can choose a new PIN.\n\nThe link only works for 30 minutes, and only once, so nobody else can use it.",
    category: "safety",
    emoji: "🔑",
    kids_ok: true,
  },
  {
    key: "2026-11-theme-ai-chat",
    date: "2026-11-14",
    title: "The Theme AI can talk now 🎨",
    content:
      "When you make a theme, you can chat with the Theme AI like a friend. Tell it \"make it feel like the beach\", then \"a bit darker\", then \"make the send button red\". It remembers what you said and changes the theme as you talk.\n\nYou can also ask it questions, like what a colour does.",
    category: "fun",
    emoji: "🎨",
    kids_ok: true,
  },
  {
    key: "2026-11-chat-list-fix",
    date: "2026-11-13",
    title: "Your chat list is fixed",
    content:
      "Your chats now show the real last message instead of scrambled letters. The list scrolls all the way down, and your friends row slides sideways when you have lots of friends.",
    category: "update",
    emoji: "💬",
    kids_ok: true,
  },
  {
    key: "2026-10-meetings",
    date: "2026-10-01",
    title: "Meetings are here! 🎥",
    content:
      "Start a video meeting and invite up to 8 people with one link. Great for homework groups and family calls.\n\nTap More → Meetings to start one.",
    category: "update",
    emoji: "🎥",
    kids_ok: true,
  },
  {
    key: "tip-never-share-pin",
    date: "2026-11-14",
    title: "Keep your PIN secret",
    content:
      "Never tell anyone your PIN or your password, not even a best friend. UMS will never ask you for them. If someone does, tell a grown-up you trust.",
    category: "safety",
    emoji: "🛡️",
    kids_ok: true,
  },
];

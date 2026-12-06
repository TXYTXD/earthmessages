import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { UPDATES } from "@/content/updates";

export type NewsCategory = "update" | "fun" | "tip" | "safety";
export const NEWS_CATEGORIES: NewsCategory[] = ["update", "fun", "tip", "safety"];

/** The reactions a reader can leave. Fixed, and fixed on the server too. */
export const NEWS_REACTIONS = ["👍", "❤️", "😂", "🎉", "😮"] as const;
export type NewsReaction = (typeof NEWS_REACTIONS)[number];

export interface NewsPost {
  /** "update:<key>" for posts from the update log, the row id otherwise */
  id: string;
  title: string;
  content: string;
  category: NewsCategory;
  emoji: string;
  kids_ok: boolean;
  created_at: string;
  /** How many of each reaction, and which ones are mine */
  reactions: Record<string, number>;
  mine: Set<string>;
}

const LAST_SEEN_KEY = "ums-news-last-seen";
const UPDATE_PREFIX = "update:";

/** When this person last opened the News page (0 if never). */
export function readNewsLastSeen(): number {
  try {
    const v = Number(localStorage.getItem(LAST_SEEN_KEY));
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

/** Marks every post published so far as read. */
export function markNewsSeen() {
  try {
    localStorage.setItem(LAST_SEEN_KEY, String(Date.now()));
  } catch {
    /* private browsing */
  }
}

// An update's date is a day; show it at midday so no time zone moves it.
const updateTime = (date: string) => new Date(`${date}T12:00:00`).toISOString();

/** The update log, shaped like database posts. */
function updatePosts(): NewsPost[] {
  return UPDATES.map((u) => ({
    id: UPDATE_PREFIX + u.key,
    title: u.title,
    content: u.content,
    category: u.category,
    emoji: u.emoji,
    kids_ok: u.kids_ok,
    created_at: updateTime(u.date),
    reactions: {},
    mine: new Set<string>(),
  }));
}

/** When the newest post went out, without asking the server. */
export function newestUpdateTime(): number {
  return Math.max(0, ...UPDATES.map((u) => new Date(updateTime(u.date)).getTime()));
}

type ReactionRow = { post_id: string | null; post_key?: string | null; user_id: string; emoji: string };

export function useNews() {
  const { user } = useAuth();
  const [posts, setPosts] = useState<NewsPost[]>(updatePosts);
  const [loading, setLoading] = useState(true);

  const refetch = useCallback(async () => {
    const { data: rows, error } = await supabase
      .from("news_posts")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) console.error("[News] could not load older posts:", error);

    // Reactions on update-log posts are stored by key. A database that has
    // not had that column added yet still gives the reactions it has.
    let reacts: ReactionRow[] = [];
    const withKey = await (supabase.from("news_reactions") as any).select("post_id, post_key, user_id, emoji");
    if (!withKey.error) reacts = withKey.data ?? [];
    else {
      const plain = await supabase.from("news_reactions").select("post_id, user_id, emoji");
      reacts = (plain.data as ReactionRow[] | null) ?? [];
    }

    const byPost = new Map<string, { counts: Record<string, number>; mine: Set<string> }>();
    for (const r of reacts) {
      const id = r.post_key ? UPDATE_PREFIX + r.post_key : r.post_id;
      if (!id) continue;
      const slot = byPost.get(id) ?? { counts: {}, mine: new Set<string>() };
      slot.counts[r.emoji] = (slot.counts[r.emoji] ?? 0) + 1;
      if (r.user_id === user?.id) slot.mine.add(r.emoji);
      byPost.set(id, slot);
    }

    const older: NewsPost[] = (rows ?? []).map((r) => ({
      id: r.id,
      title: r.title,
      content: r.content,
      category: (NEWS_CATEGORIES.includes(r.category as NewsCategory) ? r.category : "update") as NewsCategory,
      emoji: r.emoji || "📣",
      kids_ok: r.kids_ok ?? true,
      created_at: r.created_at,
      reactions: {},
      mine: new Set<string>(),
    }));

    const all = [...updatePosts(), ...older]
      .map((p) => ({ ...p, reactions: byPost.get(p.id)?.counts ?? {}, mine: byPost.get(p.id)?.mine ?? new Set<string>() }))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    setPosts(all);
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  /** Posts newer than the last visit, for a dot on the menu. */
  const unseenCount = useMemo(() => {
    const seen = readNewsLastSeen();
    return posts.filter((p) => new Date(p.created_at).getTime() > seen).length;
  }, [posts]);

  const toggleReaction = useCallback(
    async (postId: string, emoji: NewsReaction): Promise<"ok" | "signin"> => {
      if (!user) return "signin";
      const post = posts.find((p) => p.id === postId);
      const had = post?.mine.has(emoji) ?? false;

      // Answer the tap straight away; the server catches up.
      setPosts((prev) =>
        prev.map((p) => {
          if (p.id !== postId) return p;
          const mine = new Set(p.mine);
          const reactions = { ...p.reactions };
          if (had) {
            mine.delete(emoji);
            reactions[emoji] = Math.max(0, (reactions[emoji] ?? 1) - 1);
          } else {
            mine.add(emoji);
            reactions[emoji] = (reactions[emoji] ?? 0) + 1;
          }
          return { ...p, mine, reactions };
        })
      );

      // Update-log posts are reacted to by key; older posts by row id.
      const isUpdate = postId.startsWith(UPDATE_PREFIX);
      const [column, value] = isUpdate ? ["post_key", postId.slice(UPDATE_PREFIX.length)] : ["post_id", postId];
      const table = supabase.from("news_reactions") as any;
      const { error } = had
        ? await table.delete().eq(column, value).eq("user_id", user.id).eq("emoji", emoji)
        : await table.insert({ [column]: value, user_id: user.id, emoji });
      if (error) {
        console.error("[News] reaction failed:", error);
        void refetch();
      }
      return "ok";
    },
    [user, posts, refetch]
  );

  return { posts, loading, unseenCount, refetch, toggleReaction };
}

/**
 * Just the dot: is there news this person has not seen? Light enough to
 * sit in the menu without pulling the whole page's data.
 */
export function useNewsUnread(): boolean {
  const [unread, setUnread] = useState(() => newestUpdateTime() > readNewsLastSeen());
  useEffect(() => {
    if (unread) return;
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from("news_posts")
        .select("created_at")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cancelled || !data) return;
      setUnread(new Date(data.created_at).getTime() > readNewsLastSeen());
    })();
    return () => {
      cancelled = true;
    };
  }, [unread]);
  return unread;
}

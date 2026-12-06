import { grams } from "./affinity";
import { classify } from "./domains";
export { mapLimit } from "./zhihu";
export { classify } from "./domains";
import { interleaveQuestionTitles } from "./prompt-titles";
import { hash, mapLimit, Zhihu, type Row } from "./zhihu";
import type { Graph, Source } from "./types";

export const day = 86400000;
export function clean(s: unknown, limit = 2500) {
  return String(s ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}
const validTime = (x: unknown) =>
  Number(x) >= 86400 && Number(x) <= Date.now() / 1000 ? Number(x) : undefined;
export function normalize(
  row: Row,
  origin: Source["origin"],
  title?: string,
  follows = new Set<string>(),
): Source | null {
  let url: URL;
  try {
    url = new URL(row.Url);
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" || url.username || url.password || url.port ||
    !["www.zhihu.com", "zhuanlan.zhihu.com", "zhihu.com", "m.zhihu.com"].includes(url.hostname)
  )
    return null;
  const match =
    url.pathname.match(/^\/(?:question\/\d+\/)?(answer)\/(\d+)\/?$/) ??
    url.pathname.match(/^\/(p|pin|question|zvideo)\/(\d+)\/?$/);
  if (!match) return null;
  if (url.hostname === "m.zhihu.com") url.hostname = "www.zhihu.com";
  url.search = "";
  url.hash = "";
  const text = clean(row.ContentText || row.Summary);
  const name = clean(row.Title || title || text.slice(0, 60), 240);
  if (!name) return null;
  const author = clean(row.Author?.Name || row.AuthorName, 100);
  const created = validTime(row.CreatedAt || row.CreateTime);
  return {
    id: match[1] + "-" + match[2],
    url: url.href,
    title: name,
    text,
    author,
    headline: clean(row.Author?.Headline || row.Headline, 220),
    badge: clean(row.AuthorBadgeText, 100) || undefined,
    authority: row.AuthorityLevel || undefined,
    followed: Boolean(follows.has(row.Author?.UrlToken) || follows.has(author)),
    votes: row.LikeCount ?? row.VoteUpCount,
    created,
    edited: validTime(row.EditTime),
    saved:
      origin === "personal" ? (validTime(row.FavTime) ?? created) : undefined,
    origin,
    ...classify(name, text),
  };
}
export function merged(inputs: Source[]) {
  const byId = new Map<string, Source>();
  for (const next of inputs) {
    const current = byId.get(next.id);
    if (!current) {
      byId.set(next.id, next);
      continue;
    }
    // The search and favorites APIs can expose different passages of one post.
    // Preserve each verbatim passage so earlier citations survive a refresh.
    const excerpts = current.text.split("\n").filter(Boolean);
    for (const passage of next.text.split("\n").filter(Boolean)) {
      if (excerpts.some((e) => e.includes(passage))) continue;
      for (let i = excerpts.length - 1; i >= 0; i--)
        if (passage.includes(excerpts[i])) excerpts.splice(i, 1);
      excerpts.push(passage);
    }
    current.text = excerpts.join("\n");
    if (!current.author) current.author = next.author;
    if (!current.headline) current.headline = next.headline;
    if (next.imported) current.imported = true;
    if (current.title === "知乎收藏" && next.title) current.title = next.title;
    current.badge ||= next.badge;
    current.edited ??= next.edited;
    current.authority ??= next.authority;
    current.votes ??= next.votes;
    current.created ??= next.created;
    current.followed ||= next.followed;
    if (next.origin === "personal") {
      current.origin = "personal";
      current.saved = Math.max(current.saved ?? 0, next.saved ?? 0) || undefined;
    }
  }
  return [...byId.values()];
}
function bookmarkDate(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? (numeric > 1e12 ? numeric / 1000 : numeric) : Date.parse(String(value)) / 1000;
}

export function parseBookmarks(content: string): Source[] {
  const raw = content.trim();
  const sources: Source[] = [];
  function add(url: unknown, title?: unknown, text?: unknown, author?: unknown, saved?: unknown, created?: unknown) {
    if (typeof url !== "string") return;
    const source = normalize({
      Url: url.replace(/^http:\/\//i, "https://"), Title: typeof title === "string" && clean(title) || (typeof text === "string" && clean(text, 60)) || "知乎收藏",
      ContentText: typeof text === "string" ? text : "",
      AuthorName: typeof author === "string" ? author : "",
      FavTime: bookmarkDate(saved), CreatedAt: bookmarkDate(created),
    }, "personal");
    if (source) { source.imported = true; sources.push(source); }
  }
  let json: unknown;
  if (/^[{[]/.test(raw)) {
    try { json = JSON.parse(raw); } catch {
      if (/^(?:\{|\[\s*\{)/.test(raw)) return [];
    }
  }
  if (json !== undefined) {
    const pending: unknown[] = [json];
    while (pending.length) {
      const item = pending.pop();
      if (typeof item === "string") { if (/^https?:\/\//i.test(item)) add(item); continue; }
      if (!item || typeof item !== "object") continue;
      const row = item as Row;
      const url = row.Url ?? row.url ?? row.href;
      if (typeof url === "string") {
        const author = row.Author ?? row.author;
        add(url, row.Title ?? row.title ?? row.question?.title ?? row.question,
          row.Summary ?? row.ContentText ?? row.excerpt ?? row.content,
          author?.Name ?? author?.name ?? author, row.FavTime ?? row.saved ?? row.created, row.CreatedAt ?? row.created);
      }
      // Exported folders can have their own URL as well as nested bookmark arrays.
      const children = typeof url === "string" ? Object.values(item).filter(Array.isArray) : Object.values(item);
      for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]);
    }
  } else if (/<a\s[^<>]*\bhref\s*=/i.test(raw)) {
    let attributes: Map<string, string> | undefined;
    let start = 0;
    for (const tag of raw.matchAll(/<a\b([^<>]*)>|<\/a\s*>/gi)) {
      if (tag[1] !== undefined) {
        attributes = new Map();
        for (const a of tag[1].matchAll(/([:\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))
          attributes.set(a[1].toLowerCase(), a[2] ?? a[3] ?? a[4]);
        start = tag.index + tag[0].length;
      } else if (attributes) {
        add(attributes.get("href"), raw.slice(start, tag.index), "", "", attributes.get("add_date"));
        attributes = undefined;
      }
    }
  } else {
    for (const line of raw.split(/\r?\n/)) {
      const link = /https?:\/\/[^\s<>()\[\]"'，。]+/i.exec(line);
      if (!link) continue;
      const markdown = /\[([^\]]+)\]\(\s*https?:\/\//i.exec(line);
      const title = markdown?.[1] ?? (line.slice(0, link.index) + " " + line.slice(link.index + link[0].length))
        .replace(/^\s*(?:\d+[.)、]\s+|[-*>#]\s*)?|[\s<>()[\]:-]+$/g, "").trim();
      add(link[0], title);
    }
  }
  return merged(sources);
}
export type ProgressMeta = { loaded?: number; total?: number; stage?: "fetch" | "cluster" | "mine"; etaSeconds?: number };
export type Progress = (message: string, progress: number, meta?: ProgressMeta) => void;
export async function personal(api: Zhihu, progress: Progress) {
  const warnings: string[] = [];
  const authFailure = (error: unknown) =>
    error instanceof Error && /\bHTTP (401|403)$/.test(error.message);
  let folders: Row[] = [];
  let foldersDenied = false;
  let favoritesIncomplete = false;
  try {
    folders = await api.pages("/api/v1/user/favlists");
  } catch (error) {
    foldersDenied = authFailure(error);
    favoritesIncomplete = true;
    warnings.push("暂时无法读取收藏夹列表。");
  }
  const rows: Row[] = [];
  const favlists: NonNullable<Graph["favlists"]> = [];
  const totals = folders.map(f => {
    const n = f.ContentCount ?? f.ItemCount ?? f.Count;
    return n != null && Number.isSafeInteger(Number(n)) && Number(n) >= 0 ? Number(n) : undefined;
  });
  for (const [index, f] of folders.entries()) {
    if (api.signal?.aborted) {
      favoritesIncomplete = true;
      warnings.push("读取时间已到，剩余收藏夹可再次同步。");
      break;
    }
    const title = clean(f.Title, 120) || "未命名收藏夹";
    const before = rows.length;
    try {
      const items = await api.pages("/api/v1/user/favlist_contents", {
        FavlistUrlToken: f.UrlToken,
      }, 50, (loaded, total, page) => {
        // Retain successful pages if a later cursor or rate-limit retry fails.
        if (page) rows.push(...page);
        if (total !== undefined) totals[index] = total;
        const all = totals.every(n => n !== undefined) ? totals.reduce<number>((sum, n) => sum + n!, 0) : undefined;
        const count = before + loaded;
        const fraction = all ? count / Math.max(count, all) : (index + loaded / Math.max(loaded, total || 200)) / folders.length;
        progress("正在读取收藏夹「" + title + "」", 2 + 56 * fraction, { stage: "fetch", loaded: count, total: all });

      });
      rows.length = before;
      for (const row of items) rows.push(row);
      if ((totals[index] ?? 0) > items.length || (totals[index] === undefined && items.length === 6000)) {
        favoritesIncomplete = true;
        warnings.push("收藏夹「" + title + "」只读取了 " + items.length + " 篇。");
      } else totals[index] = items.length;
    } catch {
      favoritesIncomplete = true;
      warnings.push("收藏夹「" + title + "」未能完整读取。");
    }
    favlists.push({ title, count: rows.length - before, isPublic: typeof f.IsPublic === "boolean" ? f.IsPublic : undefined });
  }
  let follows: Row[] = [];
  try {
    follows = await api.pages("/api/v1/user/followees", {}, 50, undefined, 150);
  } catch {
    warnings.push("暂时无法读取关注列表。");
  }
  const followNames = new Set<string>(
    follows.flatMap((f) => [f.Fullname, f.UrlToken]).filter(Boolean),
  );
  let recent: Row[] = [];
  try {
    recent = (await api.data("/api/v1/user/collections", { Limit: 50 }))?.Items ?? [];
  } catch (error) {
    if (foldersDenied && authFailure(error)) throw error;
    favoritesIncomplete = true;
    warnings.push("暂时无法读取近期收藏。");
  }
  let authored: Row[] = [];
  try {
    authored = await api.pages("/api/v1/user/contents", { ContentType: "answer" }, 50, undefined, 50);
  } catch {
    warnings.push("暂时无法读取个人回答。");
  }
  rows.push(...recent);
  const values = rows
    .map((x) => normalize(x, "personal", undefined, followNames))
    .filter((s): s is Source => !!s);
  const sources = merged(values);
  const fingerprint = hash(
    JSON.stringify([
      sources
        .map((s) => [s.id, s.saved, s.text, s.author, s.headline])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      follows
        .map((f) => [f.UrlToken, f.Headline])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      authored.map((s) => s.Url).sort(),
      recent.map((s) => s.Url).sort(),
      favlists,
      ...warnings,
    ]),
  );
  return {
    sources,
    fingerprint,
    followNames,
    favoritesIncomplete,
    favlists,
    warnings,
    authored,
    rows: rows.length,
    follows: follows.length,
  };
}
export type Corpus = {
  schema?: number;
  favlists?: Graph["favlists"];
  sources: Source[];
  prompts: string[];
  warnings: string[];
  paths: string[];
  fingerprint: string;
  collected: string;
};
export async function collect(
  api: Zhihu,
  privateData: Awaited<ReturnType<typeof personal>>,
  progress: Progress,
): Promise<Corpus> {
  const warnings = new Set<string>(privateData.warnings);
  const soft = async (
    endpoint: string,
    params: Record<string, string | number>,
    ttl = day,
  ) => {
    try {
      return ((await api.data(endpoint, params, ttl))?.Items as Row[]) ?? [];
    } catch (err) {
      warnings.add(String((err as Error).message));
      return [];
    }
  };
  const core = privateData.sources;
  const large = core.length >= 400;
  const communityLimit = large ? 320 : Math.max(120, core.length * 4);
  const groups = new Map<string, Source[]>();
  for (const s of [...core].sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0))) {
    const arr = groups.get(s.cluster) ?? [];
    if (arr.length < 12 && !arr.some((x) => x.title === s.title)) arr.push(s);
    groups.set(s.cluster, arr);
  }
  const topics: Source[] = [];
  for (let i = 0; i < 12; i++)
    for (const group of groups.values()) if (group[i]) topics.push(group[i]);
  const hot = large ? [] : await soft("/api/v1/content/hot_list", { Limit: 15 }, 3600000);
  const recommended = large ? [] : await soft(
    "/api/v1/user/question_recommendations",
    { Count: 10 },
    3600000,
  );
  const prompts = large ? topics.slice(0, 12).map(s => s.title) : interleaveQuestionTitles(hot, recommended);
  const source = (r: Row, title?: string) =>
    normalize(r, "community", title, privateData.followNames);
  const extra: (Source | null)[] = privateData.authored.map((s) => source(s));
  progress("发现个性化母问题，扩展同题回答", 22);
  const contextual = large ? [] : (
    await mapLimit(topics.slice(0, 8), 2, async (s) =>
      soft("/api/v1/user/question_recommendations", {
        Query: s.title.slice(0, 90),
        Count: 5,
      }),
    )
  ).flat();
  const qs = [
    ...new Map(
      (core.length >= 8 ? contextual : [...contextual, ...recommended, ...hot])
        .filter((x) => x.Url)
        .map((x) => [String(x.Url).split("?")[0], x]),
    ).values(),
  ].slice(0, large ? 0 : Math.min(core.length >= 80 ? 12 : 40, Math.ceil(communityLimit / 20)));
  const answerSets = await mapLimit(qs, 3, async (q) =>
    (
      await soft("/api/v1/content/question_answers", {
        QuestionUrl: q.Url,
        Offset: 0,
        Limit: 20,
      })
    ).map((r) => source(r, q.Title)),
  );
  extra.push(...answerSets.flat());
  progress("检索收藏议题，并核对近 180 天的实测记录", 35);
  const search = async (s: Source) =>
    (
      await soft("/api/v1/content/zhihu_search", {
        Query: s.title.slice(0, 90),
        Count: 10,
      })
    ).map((r) => source(r));
  extra.push(...(await mapLimit(topics.slice(0, large ? 6 : Math.min(core.length >= 80 ? 18 : 65, Math.ceil(communityLimit / 10))), 3, search)).flat());
  if (large || core.length < 8) {
    const horizon = Math.floor(Date.now() / 1000) - 180 * 86400;
    // Query ordering uses median source age and density, not migration timestamps.
    const oldGroups = [...groups.values()].sort(
      (a, b) => staleness(b) - staleness(a),
    );
    await mapLimit(large ? oldGroups.slice(0, 2) : oldGroups, 2, async (group) => {
      const sample = [...group]
        .filter((s) => s.created)
        .sort((a, b) => (a.created ?? 0) - (b.created ?? 0))[0];
      if (!sample) return;
      const q = sample.title.slice(0, 70);
      const recent = await soft("/api/v1/content/global_search", {
        Query: q,
        Count: 15,
        SearchDB: "realtime",
        Filter: "publish_time>=" + horizon,
      });
      const local = large ? [] : await soft("/api/v1/content/zhihu_search", {
        Query: q + " 最新实践",
        Count: 10,
      });
      extra.push(...[...recent, ...local].map((r) => source(r)));
    });
  }
  if (core.length < 8) {
    const bases = await soft("/api/v1/knowledge/bases", {});
    // Only query nonempty knowledge bases. Attach evidence only when the API supplies an actual Zhihu post.
    const base = bases.find((b) => Number(b.ContentCount) > 0);
    if (base && topics[0]) {
      try {
        const hits = await api.data("/api/v1/knowledge/search", {}, day, {
          KnowledgeBaseID: base.KnowledgeBaseID,
          Query: topics[0].title,
        });
        extra.push(...(hits.Items ?? []).map((r: Row) => source(r)));
      } catch (err) {
        warnings.add((err as Error).message);
      }
    }
  }
  const community = merged(extra.filter((s): s is Source => !!s));
  const termsByRegion = new Map<string, Set<string>>();
  for (const s of core) {
    const terms = termsByRegion.get(s.cluster) ?? new Set<string>();
    for (const term of grams(s.title)) terms.add(term);
    termsByRegion.set(s.cluster, terms);
  }
  const ranked = community.map(s => {
    const local = termsByRegion.get(s.cluster);
    const words = grams(s.title);
    let hits = 0;
    for (const word of words) if (local?.has(word)) hits++;
    const score = (local ? 1 : 0) + 4 * hits / Math.max(1, words.size) + .1 * Math.log1p(Math.max(0, s.votes ?? 0));
    return { s, score };
  }).sort((a, b) => b.score - a.score || a.s.id.localeCompare(b.s.id));
  const sources = merged([...core, ...ranked.slice(0, communityLimit).map(r => r.s)]);
  if (core.length < privateData.rows)
    warnings.add(
      "收藏夹返回 " +
        privateData.rows +
        " 条记录，合并重复链接、筛除无可定位原帖记录后保留 " +
        core.length +
        " 篇。",
    );
  return {
    sources,
    prompts,
    warnings: [...warnings],
    paths: [...api.paths],
    fingerprint: privateData.fingerprint,
    favlists: privateData.favlists,
    collected: new Date().toISOString(),
  };
}
export function staleness(group: Source[]) {
  const ages = group
    .filter((s) => s.created)
    .map((s) => (Date.now() / 1000 - s.created!) / (365.25 * 86400))
    .sort((a, b) => a - b);
  const median = ages[Math.floor(ages.length / 2)] ?? 0;
  return Math.log1p(ages.length) * (1 - 2 ** (-median / 2));
}

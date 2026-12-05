import { interleaveQuestionTitles } from "./prompt-titles";
import { hash, Zhihu, type Row } from "./zhihu";
import type { Source } from "./types";

export const day = 86400000;
const lobes = [
  [
    "模型与学习",
    "left",
    "AI|机器学习|模型|人工智能|神经网络|强化学习|大语言|训练|GPT|算法|agent|RAG|推理|数学",
  ],
  [
    "工程与计算",
    "left",
    "计算机|开发|代码|程序|系统设计|工程师|芯片|编程|数据结构|架构|开源|软[硬件]|软件|技术栈|编译",
  ],
  [
    "自然与实验",
    "left",
    "物理|科学|实验|化学|生物|医学|细胞|宇宙|天文|脑科|电[池路]|基因|疾病|能源|量子|材料",
  ],
  [
    "研究与方法",
    "left",
    "科研|博士|论文|研究生|研究方法|统计|文献|学术|导师|期刊|论证|课题|实验室",
  ],
  [
    "市场与资本",
    "right",
    "市[场值]|投资|经济|房[地产价]|股票|股市|金融|利率|A股|土地|货币|交易|财政|基金|盈利|炒股",
  ],
  [
    "劳动与组织",
    "right",
    "职[场业]|工作|程序员|大厂|创业|团队|岗位|裁员|工资|就业|公司|跳槽|管理|老板|收入|考公",
  ],
  [
    "教育与流动",
    "right",
    "教育|大学|高考|考研|学校|专业|报考|学生|家庭|阶[级层]|上岸|父母|孩子|留学",
  ],
  [
    "历史与制度",
    "right",
    "历史|战争|国家|制度|政治|文明|朝代|封建|政府|政策|社会|权力|美国|中国",
  ],
  [
    "心理与选择",
    "right",
    "心理|情[绪感]|认知|关系|婚|人生|选择|成长|朋友|内心|体验|焦虑|性格|感受|生活",
  ],
] as const;
const patterns = lobes.map((x) => new RegExp(x[2], "gi"));
export function classify(
  title: string,
  body: string,
): Pick<Source, "side" | "cluster"> {
  const scores = patterns.map(
    (re) =>
      (title.match(re)?.length ?? 0) * 4 +
      (body.slice(0, 380).match(re)?.length ?? 0),
  );
  let idx = scores.indexOf(Math.max(...scores));
  if (!scores[idx]) return { side: "right", cluster: "经验与观察" };
  return { side: lobes[idx][1], cluster: lobes[idx][0] };
}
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
    url.protocol !== "https:" ||
    !["www.zhihu.com", "zhuanlan.zhihu.com", "zhihu.com"].includes(url.hostname)
  )
    return null;
  const match =
    url.pathname.match(/^\/(?:question\/\d+\/)?(answer)\/(\d+)\/?$/) ??
    url.pathname.match(/^\/(p|pin|question)\/(\d+)\/?$/);
  if (!match) return null;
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
    current.badge ||= next.badge;
    current.edited ??= next.edited;
    current.authority ??= next.authority;
    current.votes ??= next.votes;
    current.created ??= next.created;
    current.followed ||= next.followed;
    if (next.origin === "personal") {
      current.origin = "personal";
      current.saved = next.saved;
    }
  }
  return [...byId.values()];
}
export type Progress = (message: string, progress: number) => void;
export async function personal(api: Zhihu, progress: Progress) {
  const folders = await api.pages("/api/v1/user/favlists");
  const rows: Row[] = [];
  for (const f of folders) {
    rows.push(
      ...(await api.pages("/api/v1/user/favlist_contents", {
        FavlistUrlToken: f.UrlToken,
      })),
    );
    progress(
      "已读取「" + clean(f.Title) + "」 · 累计 " + rows.length + " 条收藏",
      12,
    );
  }
  const follows = await api.pages("/api/v1/user/followees");
  const followNames = new Set<string>(
    follows.flatMap((f) => [f.Fullname, f.UrlToken]).filter(Boolean),
  );
  const recent = await api.data("/api/v1/user/collections", { Limit: 50 });
  const authored = await api.pages(
    "/api/v1/user/contents",
    { ContentType: "answer" },
    20,
  );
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
      (recent.Items ?? []).map((s: Row) => s.Url).sort(),
    ]),
  );
  return {
    sources,
    fingerprint,
    followNames,
    authored,
    rows: rows.length,
    follows: follows.length,
  };
}
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
) {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (;;) {
        const index = next++;
        if (index >= items.length) return;
        out[index] = await fn(items[index], index);
      }
    }),
  );
  return out;
}
export type Corpus = {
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
  const warnings = new Set<string>();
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
  const groups = new Map<string, Source[]>();
  for (const s of [...core].sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0))) {
    const arr = groups.get(s.cluster) ?? [];
    if (!arr.some((x) => x.title === s.title)) arr.push(s);
    groups.set(s.cluster, arr);
  }
  const topics: Source[] = [];
  for (let i = 0; i < 12; i++)
    for (const group of groups.values()) if (group[i]) topics.push(group[i]);
  const hot = await soft("/api/v1/content/hot_list", { Limit: 15 }, 3600000);
  const recommended = await soft(
    "/api/v1/user/question_recommendations",
    { Count: 10 },
    3600000,
  );
  const prompts = interleaveQuestionTitles(hot, recommended);
  const source = (r: Row, title?: string) =>
    normalize(r, "community", title, privateData.followNames);
  const extra: (Source | null)[] = privateData.authored.map((s) => source(s));
  progress("发现个性化母问题，扩展同题回答", 22);
  const contextual = (
    await mapLimit(topics.slice(0, 8), 2, async (s) =>
      soft("/api/v1/user/question_recommendations", {
        Query: s.title.slice(0, 90),
        Count: 5,
      }),
    )
  ).flat();
  const qs = [
    ...new Map(
      [...contextual, ...recommended, ...hot]
        .filter((x) => x.Url)
        .map((x) => [String(x.Url).split("?")[0], x]),
    ).values(),
  ].slice(0, 40);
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
  extra.push(...(await mapLimit(topics.slice(0, 65), 3, search)).flat());
  const horizon = Math.floor(Date.now() / 1000) - 180 * 86400;
  // Query ordering uses median source age and density, not migration timestamps.
  const oldGroups = [...groups.values()].sort(
    (a, b) => staleness(b) - staleness(a),
  );
  await mapLimit(oldGroups, 2, async (group) => {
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
    const local = await soft("/api/v1/content/zhihu_search", {
      Query: q + " 最新实践",
      Count: 10,
    });
    extra.push(...[...recent, ...local].map((r) => source(r)));
  });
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
  const sources = merged([...core, ...extra.filter((s): s is Source => !!s)]);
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

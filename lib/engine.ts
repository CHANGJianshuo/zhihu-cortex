import path from "node:path";
import {
  Zhihu,
  hash,
  locked,
  readCache,
  scope,
  writeCache,
  zhidaModel,
} from "./zhihu";
import { subtopics } from "./clusters";
import {
  collect,
  day,
  merged,
  normalize,
  personal,
  type Corpus,
  type Progress,
} from "./corpus";
import { affinity, infer, mine, type Pair } from "./mining";
import type { Graph, Source } from "./types";
import type { Row } from "./zhihu";

const file = (uid: string, name: string) =>
  path.join(scope(uid), name + ".json");
export const readGraph = (uid: string) => readCache<Graph>(file(uid, "graph"));
export const quota = (token?: string) =>
  new Zhihu("quota", token).data("/api/v1/quota");

export async function build(
  uid: string,
  token?: string,
  progress: Progress = () => {},
) {
  return locked("graph:" + uid, async () => {
    const api = new Zhihu(uid, token);
    progress("正在读取知乎收藏夹与关注答主", 4);
    const privateData = await personal(api, progress);
    const previous = await readGraph(uid);
    let corpus = await readCache<Corpus>(file(uid, "corpus"));
    const valid =
      corpus?.fingerprint === privateData.fingerprint &&
      Date.now() - Date.parse(corpus.collected) < day;
    if (previous && valid && previous.builtAt === corpus!.collected) {
      progress("收藏指纹一致，载入已验证的皮层", 100);
      return previous;
    }
    if (!valid || !corpus) {
      corpus = await collect(api, privateData, progress);
      await writeCache(file(uid, "corpus"), corpus);
    }
    progress("定位左右半球核团，筛选高分歧证据对", 46);
    const { insights, warnings } = await mine(api, corpus.sources, progress);
    const retained = (previous?.insights ?? []).filter(
      (x) => x.kind === "live" || x.adopted,
    );
    const extraSources = new Set(retained.flatMap((x) => x.sources));
    const graph: Graph = {
      sources: merged([
        ...corpus.sources,
        ...(previous?.sources ?? []).filter((s) => extraSources.has(s.id)),
      ]),
      insights: [
        ...new Map([...insights, ...retained].map((x) => [x.id, x])).values(),
      ],
      builtAt: corpus.collected,
      prompts: corpus.prompts,
      warnings: [...corpus.warnings, ...warnings],
      provenance: [
        ...new Set([
          ...api.paths,
          ...corpus.paths,
          ...(insights.length ? [zhidaModel] : []),
        ]),
      ],
    };
    graph.clusters = subtopics(graph.sources);
    await writeCache(file(uid, "graph"), graph);
    progress("连接组已保存", 100);
    return graph;
  });
}

export type ProbeMode = "live" | "challenge" | "collision" | "probe" | "bridge";
export async function probe(
  uid: string,
  token: string | undefined,
  question: string,
  mode: ProbeMode | string = "live",
  sourceIds: string[] = [],
  progress: (message: string) => void = () => {},
) {
  const q = question.trim();
  if (!q || q.length > 600) throw new Error("请输入 1 至 600 字的议题");
  return locked("graph:" + uid, async () => {
    const api = new Zhihu(uid, token);
    const graph = await readGraph(uid);
    if (!graph) throw new Error("请先同步知乎收藏");
    const collision = mode === "collision" || mode === "bridge";
    const challenge = mode === "challenge";
    const pinned = sourceIds
      .slice(0, 2)
      .map((id) => graph.sources.find((s) => s.id === id))
      .filter((s): s is Source => !!s);
    const cacheFile = file(
      uid,
      "probes/" +
        hash(
          JSON.stringify([
            q,
            mode,
            sourceIds,
            graph.builtAt,
            new Date().toISOString().slice(0, 10),
          ]),
        ),
    );
    const cached = await readCache<string>(cacheFile);
    const old = graph.insights.find((i) => i.id === cached);
    if (old) {
      progress("命中今日已核验的议题缓存");
      return { graph, insight: old };
    }
    const cutoff = Math.floor(Date.now() / 1000) - 90 * 86400;
    let extra: Source[] = [];
    let pairs: Pair[];
    let communityOnly = false;
    if (collision) {
      if (pinned.length !== 2 || pinned[0].id === pinned[1].id)
        throw new Error("请选择两处不同的证据锚点");
      if (pinned[0].side === "right" && pinned[1].side === "left")
        pinned.reverse();
      pairs = [{ a: pinned[0], b: pinned[1], score: 1 }];
    } else {
      const search = q.slice(0, 120);
      progress(
        challenge ? "正在核对近 90 天的全网与站内证据" : "正在检索知乎站内原帖",
      );
      const [site, web] = await Promise.all([
        api.data(
          "/api/v1/content/zhihu_search",
          { Query: search, Count: 10 },
          challenge ? 60000 : 300000,
        ),
        challenge
          ? api.data(
              "/api/v1/content/global_search",
              {
                Query: search,
                Count: 15,
                SearchDB: "realtime",
                Filter: "publish_time>=" + cutoff,
              },
              60000,
            )
          : Promise.resolve({ Items: [] }),
      ]);
      extra = merged(
        [...(site.Items ?? []), ...(web.Items ?? [])]
          .map((r: Row) => normalize(r, "community"))
          .filter(
            (s): s is Source =>
              !!s && s.text.length > 40 && !s.id.startsWith("question-"),
          ),
      );
      if (challenge)
        extra = extra.filter((s) => s.created && s.created >= cutoff);
      progress("找到 " + extra.length + " 篇可追溯的新证据");
      if (!extra.length)
        throw new Error(
          challenge
            ? "近 90 天检索未返回带可验证发布日期的知乎实测；原判断保留。"
            : "未找到可溯源的知乎回答，请尝试更具体的议题。",
        );
      const relevance = (s: Source) =>
        3 * affinity(q, s.title) + affinity(q, s.text.slice(0, 240));
      const ranked = graph.sources
        .filter((s) => s.origin === "personal" && s.text.length > 35)
        .map((s) => ({ s, score: relevance(s) }))
        .filter((x) => x.score > 0.15)
        .sort((a, b) => b.score - a.score);
      const memories = pinned.length
        ? pinned
        : ranked.slice(0, 4).map((x) => x.s);
      communityOnly = !memories.length;
      if (communityOnly) progress("收藏中尚无相近经验，比较同题社区原帖");
      const candidates = memories.length ? memories : extra.slice(0, 4);
      pairs = [];
      for (const a of candidates)
        for (const [rank, b] of extra.entries())
          if (a.id !== b.id && !(a.author && a.author === b.author))
            pairs.push({
              a,
              b,
              score:
                relevance(b) +
                affinity(a.title, b.title) +
                Number(!!b.author) * 0.1 +
                (10 - rank) * 0.02,
            });
      pairs.sort((a, b) => b.score - a.score);
      const unique = new Set<string>();
      pairs = pairs
        .filter((x) => {
          if (unique.has(x.b.id)) return false;
          unique.add(x.b.id);
          return true;
        })
        .slice(0, 5);
    }
    if (!pairs.length) throw new Error("缺少来自独立原帖的对照材料");
    const kind =
      collision && pinned[0].side !== pinned[1].side ? "bridge" : "live";
    progress("已筛出 " + pairs.length + " 组对照，正在排队等待直答核验");
    const [insight] = await infer(
      api,
      kind,
      pairs,
      1,
      { left: 1 },
      challenge ? "用最近 90 天的原帖检验当前边界：" + q : q,
      false,
    );
    if (!insight) throw new Error("直答未能给出符合证据与处境结构的判断。");
    if (communityOnly) insight.bias = "个人收藏未命中。" + insight.bias;
    const ids = new Set(insight.sources);
    const currentIds = new Set(graph.sources.map((s) => s.id));
    const cited = extra.filter((s) => ids.has(s.id));
    const added = cited.filter((s) => !currentIds.has(s.id));
    for (const source of added) {
      source.region = source.cluster;
      const neighbors = graph.sources.filter(
        (s) => s.region === source.region && s.side === source.side,
      );
      const best = neighbors
        .map((s) => ({
          s,
          score:
            affinity(source.title, s.title) +
            affinity(source.text.slice(0, 140), s.text.slice(0, 140)),
        }))
        .sort((a, b) => b.score - a.score)[0];
      if (best) source.cluster = best.s.cluster;
      const nucleus = graph.clusters?.find(
        (c) =>
          c.name === source.cluster &&
          c.side === source.side &&
          c.region === source.region,
      );
      if (nucleus) nucleus.size++;
      else {
        graph.clusters?.push({
          id: hash(source.region + "|" + source.cluster).slice(0, 16),
          name: source.cluster,
          region: source.region,
          side: source.side,
          size: 1,
          medianAgeYears: null,
          staleness: 0,
        });
      }
    }
    graph.sources = merged([...graph.sources, ...cited]);
    const evidence = new Map(graph.sources.map((s) => [s.id, s.text]));
    if (
      !insight.quotes.every((q, i) =>
        evidence.get(insight.sources[i])?.includes(q),
      )
    )
      throw new Error("引用未能定位至已保存原文");
    if (!graph.insights.some((s) => s.id === insight.id))
      graph.insights.push(insight);
    graph.provenance = [
      ...new Set([...graph.provenance, ...api.paths, zhidaModel]),
    ];
    await writeCache(file(uid, "graph"), graph);
    await writeCache(cacheFile, insight.id);
    progress("已校验逐字引文，回路已保存");
    return { graph, insight };
  });
}
export async function adopt(uid: string, id: string, choice: number = 0) {
  return locked("graph:" + uid, async () => {
    const graph = await readGraph(uid);
    const insight = graph?.insights.find((i) => i.id === id);
    if (!graph || !insight) throw new Error("未找到该证据回路");
    if (
      !Number.isInteger(choice) ||
      choice < 0 ||
      choice > (insight.verdicts?.length ?? 1) - 1
    )
      throw new Error("无效处境组合");
    insight.adopted = true;
    insight.choice = choice;
    await writeCache(file(uid, "graph"), graph);
    return graph;
  });
}

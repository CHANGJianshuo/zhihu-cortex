import type { Source } from "./types";
import { domains, domainOf } from "./domains";
import { hash } from "./zhihu";
import { staleness } from "./corpus";

// Sparse TF-IDF, deterministic farthest-first seeding and four Lloyd updates.
// Keep field anchors stable; fit subtopics independently within each macro region.
type Vector = Map<string, number>;
const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
const common = new Set(
  "如何 什么 为什么 一个 哪些 可以 自己 时候 知道 知乎 不是 就是 还是 怎么 觉得 问题 现在 其实 如果 这种 我们 那些 但是 不能 怎么样 有人 真的 没有 因为 这个 他们 可能 这些 大家 非常 一点 很多 答案 那么 回答 这样 对于 什么样 怎样 看待 能够 认为 比较 已经 其中 以及 作为 只是 什么样的 一下 而且 自己的 评价 通过 怎么办 现在的 意思 觉得 不会 会不会 等于 甚至 差不多 不值钱 日期 都有 所以 为何 什么样子 第一 第二 东西 越来越 原因 进行 开始 经历 情况 当时 一些 一个 怎样 怎样的 确实 需要 看到 最后 首先 只有 之前 一般 直接 特别 基本 实际 目前 了解 发展 什么样 为什么 怎么看 那些 忠告 你有 悲哀 什么时候 怎么样的 你是 至今 你的 什么样的 他们的 原来的 主要 你听过 你有过 出于 图片 一边 愿意 吃得 做到 时候 以前 哪些人 应当 能去 下去 不下去 给人 其实 现在 经典 原来 感到 亲自 放弃 告诉 真实 一方面 另一方面 相当 一度 这些人 的话 而言 或许 不能 唯一 对不起 你觉得 要不要 某个 这么 交给 可以说 不少 那就 简直 怎么样 你们 有没有 你是怎么 难道 这样的 真的很 有没有人 为什么会 曾经 认真 回忆 一个个 从而".split(
    " ",
  ),
);
// Recognize multiword concepts split by ICU (e.g. 机器 / 学习). A label
// may be used only if its phrase actually occurs in the member documents.
const vocabulary = [...new Set(domains.flatMap(d => d.keywords))];
function concepts(text: string) {
  const value = text.toLowerCase();
  return vocabulary.filter((p) => value.includes(p.toLowerCase()));
}
function terms(text: string) {
  return [...segmenter.segment(text.toLowerCase())]
    .filter(
      (t) =>
        t.isWordLike &&
        t.segment.length >= 2 &&
        !common.has(t.segment) &&
        !/^\d+$/.test(t.segment),
    )
    .map((t) => t.segment);
}
function unit(v: Vector) {
  let square = 0;
  for (const value of v.values()) square += value * value;
  if (square > 0)
    for (const [key, value] of v) v.set(key, value / Math.sqrt(square));
  return v;
}
function dot(a: Vector, b: Vector) {
  let sum = 0;
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  for (const [key, value] of small) sum += value * (large.get(key) ?? 0);
  return sum;
}
export function subtopics(sources: Source[]) {
  const groups = new Map<string, Source[]>();
  for (const s of sources) {
    const region = s.region ?? s.cluster;
    const group = groups.get(region) ?? [];
    group.push(s);
    groups.set(region, group);
  }
  const now = Date.now() / 1000;
  const clusters = [];
  const allNames = new Set<string>();
  for (const [region, group] of groups) {
    const df: Vector = new Map();
    const titles = group.map(s => ({ words: terms(s.title), phrases: concepts(s.title) }));
    const documents = group.map((s, i) => {
      const v: Vector = new Map();
      for (const phrase of titles[i].phrases)
        v.set(phrase, (v.get(phrase) ?? 0) + 6);
      for (const term of titles[i].words) v.set(term, (v.get(term) ?? 0) + 4);
      for (const term of terms(s.text.slice(0, 160)))
        v.set(term, (v.get(term) ?? 0) + 1);
      for (const key of v.keys()) df.set(key, (df.get(key) ?? 0) + 1);
      return v;
    });
    for (const doc of documents) {
      for (const [term, n] of doc)
        doc.set(
          term,
          Math.log1p(n) * Math.log(1 + group.length / (df.get(term) ?? 1)),
        );
      unit(doc);
    }
    const k = Math.min(
      5,
      Math.max(1, Math.round(Math.sqrt(group.length / 14))),
    );
    let centers: Vector[] = [
      documents.reduce((a, b) => (a.size >= b.size ? a : b)),
    ];
    while (centers.length < k) {
      let next = 0,
        worst = Infinity;
      for (let i = 0; i < documents.length; i++) {
        const nearest = Math.max(...centers.map((c) => dot(c, documents[i])));
        if (nearest < worst) {
          worst = nearest;
          next = i;
        }
      }
      centers.push(documents[next]);
    }
    let labels: number[] = [];
    for (let step = 0; step < 4; step++) {
      const totals = centers.map(() => new Map<string, number>());
      labels = documents.map((doc) => {
        const scores = centers.map((c) => dot(c, doc));
        const idx = scores.indexOf(Math.max(...scores));
        for (const [t, weight] of doc)
          totals[idx].set(t, (totals[idx].get(t) ?? 0) + weight);
        return idx;
      });
      centers = totals.map(unit);
    }
    const used = new Set<string>();
    for (let n = 0; n < k; n++) {
      const members = group.filter((_, i) => labels[i] === n);
      if (!members.length) continue;
      const privateSources = members.filter((s) => s.origin === "personal");
      const titleWords = new Set<string>();
      const topicTerms = new Set<string>();
      for (const [i, title] of titles.entries()) {
        if (labels[i] !== n || (privateSources.length && group[i].origin !== "personal")) continue;
        for (const t of title.words) titleWords.add(t);
        for (const t of title.phrases) topicTerms.add(t);
      }
      const scored = [...centers[n]]
        .filter(
          ([t]) => (titleWords.has(t) || topicTerms.has(t)) && !used.has(t),
        )
        .map(([t, weight]) => ({
          term: t,
          score:
            weight * (topicTerms.has(t) ? 2.3 : 1) * (t.length > 2 ? 1.25 : 1),
        }))
        .sort((a, b) => b.score - a.score || a.term.localeCompare(b.term));
      const candidates = scored.filter((t) => topicTerms.has(t.term));
      const top = candidates[0]?.term ?? scored[0]?.term ?? region;
      used.add(top);
      let name = top;
      if (allNames.has(name)) name = region + " · " + top;
      if (allNames.has(name))
        name += " · " + (scored[1]?.term ?? String(n + 1));
      allNames.add(name);
      for (const s of members) {
        s.region = region;
        s.cluster = name;
      }
      const ages = privateSources
        .filter((s) => s.created)
        .map((s) => (now - s.created!) / (365.25 * 86400))
        .sort((a, b) => a - b);
      clusters.push({
        id: hash(region + "|" + name).slice(0, 16),
        name,
        region,
        side: members[0].side,
        size: members.length,
        medianAgeYears: ages.length
          ? Number(ages[Math.floor(ages.length / 2)].toFixed(2))
          : null,
        staleness: staleness(privateSources),
      });
    }
  }
  return clusters;
}

/** Rank terms by personal title frequency and their specificity to this region. */
export function personalRegions(sources: Source[]) {
  type PersonalRegion = { titles: Map<string, number>; terms: Map<string, number> };
  const regions = new Map<string, PersonalRegion>();
  const frequency = new Map<string, number>();
  for (const s of sources) {
    if (s.origin !== "personal" || !s.title) continue;
    const region = domainOf(s.region ?? s.cluster)?.region ?? s.region ?? s.cluster;
    const group = regions.get(region) ?? { titles: new Map<string, number>(), terms: new Map<string, number>() };
    regions.set(region, group);
    group.titles.set(s.title, (group.titles.get(s.title) ?? 0) + 1 + Math.log1p(Math.max(0, s.votes ?? 0)));
    const named = concepts(s.title);
    const literal = terms(s.title).filter(t => !named.some(n => n.toLowerCase().includes(t)));
    for (const word of new Set([...named, ...literal])) {
      if (!group.terms.has(word)) frequency.set(word, (frequency.get(word) ?? 0) + 1);
      group.terms.set(word, (group.terms.get(word) ?? 0) + (named.includes(word) ? 3 : 1));
    }
  }
  return [...regions].map(([region, group]) => {
    const score = ([word, count]: [string, number]) => count * Math.log1p(regions.size / frequency.get(word)!) * Math.min(word.length, 4);
    const ranked = [...group.terms].sort((a, b) => score(b) - score(a) || a[0].localeCompare(b[0]));
    const titles = [...group.titles].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([title]) => title);
    const first = ranked[0]?.[0] ?? titles[0].replace(/[？?！!。]/g, '').slice(0, 10);
    const second = ranked.find(([t]) => !first.includes(t) && !t.includes(first) && first.length + t.length < 10)?.[0];
    const label = second ? first + '与' + second : first.length < 4 ? first + '专题' : first.slice(0, 10);
    return { region, label: label || region, titles };
  });
}

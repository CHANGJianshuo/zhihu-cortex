import type { Source } from "./types";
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
const phrases =
  "机器学习 强化学习 大模型 语言模型 人工智能 AI编程 提示词 开源模型 深度学习 神经网络 学习率 训练数据 深度神经网络 数学猜想 数学证明 数学建模 数学博士 数学竞赛 计算机专业 计算机科学 计算机网络 计算机学院 计算机 应届生 程序员 软件工程师 软件开发 编程语言 操作系统 数据结构 软件工程 信息安全 工程师 互联网大厂 数据库 算力 芯片 算法 机器人 动物保护 流浪动物 流浪猫 基因编辑 生物学 心理学 脑科学 食品安全 新能源 压力测试 材料科学 医学 大学教育 高等教育 家庭教育 高考志愿 高考生 高考 本科生 招生 考研 科研 学术研究 博士生 研究生 导师 论文 退学 课题 学历 学区房 子女教育 家庭关系 亲密关系 童年 留学生 留学 考公 公务员 职业规划 职业选择 职场 失业 大厂 劳动法 劳动仲裁 创业 求职 面试 工作压力 薪资 就业 招聘 行业发展 上班 裁员 副业 交易员 资产配置 价值投资 金融专业 土地财政 房产税 房价 房地产 比特币 股票 炒股 金融市场 货币政策 基金 股票市场 股市 投资 财政 金融体系 通货膨胀 银行 证券 税收 消费主义 社会地位 阶层流动 社会阶层 历史 人口结构 法律 权力 政治 制度 立法 三国 曹操 孔融 动物福利 香港 认知偏差 认知能力 决策 焦虑 抑郁 星座 占卜 工作效率 财富自由 家庭 社交 焦虑症 原生家庭 心理创伤 房子 超市 真理 谎言 电影 戏剧 面食 饺子 馒头 肉夹馍 西安 美食 旅行 宠物 生活习惯 睡懒觉 晚睡 时间管理 稳定盈利 普通家庭 失败经历 古董 收藏品 网络游戏 饮食 热量 营养 碳水 主食 饮食习惯 阅读 书籍 名著 读研 央企 国家数据集团 运营商 知识付费 因子检验 因子 量化投资 情绪障碍 人际交往 职场文化 数据分析 法律保护 保护条例 心理咨询 选专业 计算机系 计算机学院 博士退学".split(
    " ",
  );
const domainPhrases: Record<string, string> = {
  教育与流动:
    "大学 高等教育 教育 高考 学生 学校 家庭教育 计算机专业 志愿 专业 学历 读研 导师 留学 考研 香港 退学 本科生 研究生 应届生 出国",
  劳动与组织:
    "劳动 就业 招聘 面试 失业 企业 薪资 工资 副业 考公 上班 程序员 大厂 裁员 职场 工作效率",
  市场与资本:
    "股市 股票 证券 投资 价值投资 基金 房地产 房子 房价 金融市场 资产配置 炒股 土地财政 房产税",
  历史与制度:
    "历史 立法 法律 制度 央企 战争 国家数据集团 国家 三国 曹操 孔融 政治 动物保护 劳动法",
  工程与计算:
    "工程师 计算机学院 程序员 操作系统 软件工程 算法 数据库 计算机专业 计算机 计算机系 硬件 芯片 编程 代码",
  心理与选择:
    "社交 情绪 亲密关系 心理 自我 焦虑 占卜 星座 人际交往 家庭 认知 心理学 情绪障碍 时间管理 生活习惯 睡懒觉",
  模型与学习:
    "机器学习 AI 大模型 算法 人工智能 数学猜想 模型 因子检验 强化学习 机器人 数学证明 数学竞赛 算力",
  自然与实验:
    "遗传 基因 生物学 动物保护 动物 量子 医学 外貌 长相 热量 营养 能源 食品安全 实验 物理 数学 机器人",
  研究与方法: "研究生 科研 导师 论文 课题 读研 学术研究 博士生 退学 数学博士",
};
const vocabulary = [
  ...new Set([
    ...phrases,
    ...Object.values(domainPhrases).flatMap((x) => x.split(" ")),
  ]),
];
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
    const documents = group.map((s) => {
      const v: Vector = new Map();
      for (const phrase of concepts(s.title))
        v.set(phrase, (v.get(phrase) ?? 0) + 6);
      for (const term of terms(s.title)) v.set(term, (v.get(term) ?? 0) + 4);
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
      const topicText = members.map((m) => m.title).join(" ");
      const titleWords = new Set(terms(topicText));
      const topicTerms = new Set(concepts(topicText));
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
      const domain = new Set((domainPhrases[region] ?? "").split(" "));
      const top =
        candidates.find((t) => domain.has(t.term))?.term ??
        candidates[0]?.term ??
        scored[0]?.term ??
        region;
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
      const privateSources = members.filter((s) => s.origin === "personal");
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

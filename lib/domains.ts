import type { Source } from './types'
export type Theme = 'light' | 'dark'
export type Locus = 'cerebrum' | 'brainstem' | 'cerebellum'
export interface Domain {
  region: string
  name: string
  color: string
  darkColor: string
  side: Source['side']
  locus?: Locus
  u: number
  v: number
}
function territory(region: string, side: Domain['side'], u: number, v: number, color: string, darkColor: string, terms: string, locus?: Locus) {
  const keywords = terms.split('|')
  return { region, name: region, side, u, v, color, darkColor, locus, keywords, pattern: new RegExp(terms, 'gi') }
}
export const brainstemDomain = territory('数码生活与身心日常', 'right', 0, .5, '#2563A6', '#5CE1E6', '手机|iOS|输入法|电脑|数码|睡眠|作息|饮食|营养|旅行|城市|宠物|日常', 'brainstem')
export const cerebellumDomain = territory('效率方法与创作实操', 'left', -.35, .55, '#2C7A7B', '#6EE7B7', '时间管理|知识管理|笔记|学习方法|工作流|摄影|设计|写作|剪辑|手作|烹饪|健身', 'cerebellum')
export const domains = [
  territory('大模型与智能体', 'left', .63, .25, '#1772F6', '#74ACFF', 'Agent|大模型|LLM|Claude|GPT|提示词|RAG|多模态|推理模型|对齐|智能体|大语言模型|人工智能'),
  territory('机器学习与算法', 'left', .05, .22, '#4F46E5', '#AC9DFF', '深度学习|神经网络|强化学习|可解释性|训练|微调|机器学习|算法'),
  territory('软件工程与架构', 'left', .64, .72, '#0E7490', '#59DCF3', '编程|代码|系统设计|开源|操作系统|数据库|后端|前端|OpenCode|Cursor|编译器|软件工程|计算机'),
  territory('硬件、芯片与算力', 'left', .10, .76, '#176894', '#87CFF0', '芯片|GPU|英伟达|黄仁勋|半导体|算力|硬件|机器人|自动驾驶'),
  territory('数学与理论科学', 'left', -.65, .25, '#6942A6', '#C2AAFF', '数学|猜想|庞加莱|拓扑|几何|证明|代数|物理|量子|天文|宇宙'),
  territory('生命科学与医学', 'left', -.67, .73, '#1E7E62', '#78E2BF', '生物|医学|基因|脑科学|临床|疾病|药学|细胞|实验'),
  territory('数据与量化分析', 'left', -.24, .49, '#387465', '#A1D9C9', '数据分析|统计|概率|建模|量化|因子'),
  territory('金融市场与加密资产', 'right', .72, .2, '#A66314', '#FFC97B', '股票|基金|美股|A股|比特币|加密货币|期权|估值|证券|炒股|股市|投资'),
  territory('宏观经济与房产商业', 'right', .24, .16, '#AF682B', '#F6B798', '宏观|经济|房地产|房价|土地财政|货币|通胀|商业模式|消费主义|创业'),
  territory('科技产业与人物观察', 'right', -.24, .18, '#816B19', '#D8CD74', '硅谷|大厂|互联网行业|科技史|黑客松|商业人物|行业趋势'),
  territory('求职面试与职业跃迁', 'right', -.72, .21, '#C4563A', '#FFA894', '求职|面试|八股文|简历|校招|跳槽|转行|薪资|offer|应届生'),
  territory('职场组织与体制生存', 'right', .68, .50, '#A74C65', '#F4A5BF', '管理|裁员|考公|公务员|央企|副业|上班|劳动法|组织|职场'),
  territory('高等教育与学术读研', 'right', .08, .5, '#685AC1', '#BCABFF', '大学|读研|博士|研究生|导师|论文|科研|留学|选专业|学术'),
  territory('基础教育与成长分化', 'right', -.57, .5, '#866096', '#DAB0E8', '高考|应试教育|中学|高中|寒门|晚熟|家庭教育|青少年|学校'),
  territory('影视、游戏与流行文化', 'right', .72, .8, '#935F1C', '#EEC886', '电影|导演|诺兰|动漫|二次元|游戏|Steam|音乐|科幻|剧集'),
  territory('文学、哲学与审美思考', 'right', .26, .83, '#8B497C', '#DF9FCE', '文学|小说|哲学|美学|艺术|阅读|书籍|taste|审美|思想'),
  territory('历史、法律与公共议题', 'right', -.23, .79, '#9B4D73', '#EBA7D9', '历史|朝代|三国|战争|国际关系|政治|法律|立法|制度|阶层|人口'),
  territory('心理洞察与亲密关系', 'right', -.73, .8, '#C2485C', '#FF94B6', '心理|原生家庭|情绪|焦虑|抑郁|人格|创伤|亲密关系|恋爱|婚姻|社交'),
  cerebellumDomain, brainstemDomain,
]
const regionsByName = new Map(domains.map(d => [d.region, d]))
const aliases: Record<string, string> = {
  模型与学习: '大模型与智能体', 工程与计算: '软件工程与架构', 研究与方法: '高等教育与学术读研',
  自然与实验: '生命科学与医学', 市场与资本: '金融市场与加密资产', 劳动与组织: '职场组织与体制生存',
  教育与流动: '基础教育与成长分化', 历史与制度: '历史、法律与公共议题', 心理与选择: '心理洞察与亲密关系',
  经验与观察: brainstemDomain.region, 实操与技艺: cerebellumDomain.region,
}
export function domainOf(region?: string) {
  return region ? regionsByName.get(region) ?? regionsByName.get(aliases[region]) : undefined
}
export function domainColor(region?: string, dark = false) {
  const domain = domainOf(region)
  return dark ? domain?.darkColor : domain?.color
}

/** Use a quieter version of the domain color on the cortical fibers. */
export function shellTint(color: string, dark = false) {
  const pigment = parseInt(color.slice(1), 16)
  const slate = dark ? 0x748fb5 : 0x526a80
  return (
    '#' +
    [16, 8, 0]
      .map((shift) => {
        const channel =
          ((pigment >> shift) & 255) * 0.46 + ((slate >> shift) & 255) * 0.54
        return Math.round(channel).toString(16).padStart(2, '0')
      })
      .join('')
  )
}

export function classify(title: string, body: string): Pick<Source, 'side' | 'cluster'> {
  let best = brainstemDomain, bestTitle = 0, bestBody = 0
  const excerpt = body.slice(0, 380)
  for (const domain of domains) {
    const weight = (s: string) => (s.match(domain.pattern) ?? []).reduce((n, word) => n + Math.min(5, word.length), 0)
    const titleScore = weight(title)
    if (titleScore < bestTitle) continue
    const bodyScore = weight(excerpt)
    if (titleScore > bestTitle || bodyScore > bestBody) {
      best = domain
      bestTitle = titleScore
      bestBody = bodyScore
    }
  }
  return { side: best.side, cluster: best.region }
}

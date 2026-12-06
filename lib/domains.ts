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
export const brainstemDomain = {
  region: '经验与观察',
  name: '日常与生活经验',
  color: '#2563A6',
  darkColor: '#5CE1E6',
  side: 'right',
  locus: 'brainstem',
  u: 0,
  v: 0.5,
} as const
export const cerebellumDomain = {
  region: '实操与技艺',
  name: '实操与方法沉淀',
  color: '#2C7A7B',
  darkColor: '#6EE7B7',
  side: 'left',
  locus: 'cerebellum',
  u: -0.35,
  v: 0.55,
} as const

export const domains: readonly Domain[] = [
  {
    region: '模型与学习',
    name: 'AI 与大模型',
    color: '#1772F6',
    darkColor: '#74ACFF',
    side: 'left',
    u: 0.54,
    v: 0.32,
  },
  {
    region: '工程与计算',
    name: '软件与工程',
    color: '#0E7490',
    darkColor: '#59DCF3',
    side: 'left',
    u: 0.35,
    v: 0.72,
  },
  {
    region: '研究与方法',
    name: '科研与学术',
    color: '#4F46E5',
    darkColor: '#AC9DFF',
    side: 'left',
    u: -0.43,
    v: 0.27,
  },
  {
    region: '自然与实验',
    name: '自然科学与医学',
    color: '#1E7E62',
    darkColor: '#78E2BF',
    side: 'left',
    u: -0.51,
    v: 0.7,
  },
  {
    region: '市场与资本',
    name: '金融与投资',
    color: '#B86B1F',
    darkColor: '#FFCC83',
    side: 'right',
    u: 0.64,
    v: 0.55,
  },
  {
    region: '劳动与组织',
    name: '职场与求职',
    color: '#C4563A',
    darkColor: '#FFA894',
    side: 'right',
    u: 0.12,
    v: 0.24,
  },
  {
    region: '教育与流动',
    name: '教育与成长',
    color: '#6B5AED',
    darkColor: '#BCABFF',
    side: 'right',
    u: -0.54,
    v: 0.28,
  },
  {
    region: '历史与制度',
    name: '历史、法律与社会',
    color: '#9B4D73',
    darkColor: '#EBA7D9',
    side: 'right',
    u: -0.57,
    v: 0.72,
  },
  {
    region: '心理与选择',
    name: '心理、关系与生活',
    color: '#C2485C',
    darkColor: '#FF94B6',
    side: 'right',
    u: 0.08,
    v: 0.76,
  },
  brainstemDomain,
  cerebellumDomain,
]
export function domainOf(region?: string) {
  return region ? regionsByName.get(region) : undefined
}

const regionsByName = new Map(domains.map(d => [d.region, d]))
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

const lobes = [
  [
    '模型与学习',
    'left',
    'AI|机器学习|模型|人工智能|神经网络|强化学习|大语言|训练|GPT|算法|agent|RAG|推理|数学',
  ],
  [
    '工程与计算',
    'left',
    '计算机|开发|代码|程序|系统设计|工程师|芯片|编程|数据结构|架构|开源|软[硬件]|软件|技术栈|编译',
  ],
  [
    '自然与实验',
    'left',
    '物理|科学|实验|化学|生物|医学|细胞|宇宙|天文|脑科|电[池路]|基因|疾病|能源|量子|材料',
  ],
  [
    '研究与方法',
    'left',
    '科研|博士|论文|研究生|研究方法|统计|文献|学术|导师|期刊|论证|课题|实验室',
  ],
  [
    '市场与资本',
    'right',
    '市[场值]|投资|经济|房[地产价]|股票|股市|金融|利率|A股|土地|货币|交易|财政|基金|盈利|炒股',
  ],
  [
    '劳动与组织',
    'right',
    '职[场业]|工作|程序员|大厂|创业|团队|岗位|裁员|工资|就业|公司|跳槽|管理|老板|收入|考公',
  ],
  [
    '教育与流动',
    'right',
    '教育|大学|高考|考研|学校|专业|报考|学生|家庭|阶[级层]|上岸|父母|孩子|留学',
  ],
  [
    '历史与制度',
    'right',
    '历史|战争|国家|制度|政治|文明|朝代|封建|政府|政策|社会|权力|美国|中国',
  ],
  [
    '心理与选择',
    'right',
    '心理|情[绪感]|认知|关系|婚|人生|选择|成长|朋友|内心|体验|焦虑|性格|感受|生活',
  ],
] as const
const patterns = lobes.map((x) => new RegExp(x[2], 'gi'))
export function classify(
  title: string,
  body: string,
): Pick<Source, 'side' | 'cluster'> {
  const scores = patterns.map(
    (re) =>
      (title.match(re)?.length ?? 0) * 4 +
      (body.slice(0, 380).match(re)?.length ?? 0),
  )
  let idx = scores.indexOf(Math.max(...scores))
  if (!scores[idx]) return { side: 'right', cluster: '经验与观察' }
  return { side: lobes[idx][1], cluster: lobes[idx][0] }
}

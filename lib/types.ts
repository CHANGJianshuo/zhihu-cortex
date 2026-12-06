export type Kind = 'conflict' | 'detox' | 'bridge' | 'live'
export interface Source {
  id: string
  url: string
  title: string
  text: string
  author: string
  headline: string
  badge?: string
  authority?: string | number
  imported?: boolean
  followed?: boolean
  votes?: number
  created?: number // Unix seconds
  edited?: number
  saved?: number
  origin: 'personal' | 'community'
  region?: string
  cluster: string
  side: 'left' | 'right'
}
export interface Variable {
  label: string
  options: [string, string]
}
export interface Verdict {
  winner: string
  reason: string
  action: string
} // winner is source id
export interface Insight {
  id: string
  kind: Kind
  title: string
  sources: [string, string]
  quotes: [string, string]
  bias: string
  explanation: string
  variables?: [Variable, Variable]
  verdicts?: [Verdict, Verdict, Verdict, Verdict] // index = first option index * 2 + second
  previous?: string
  changed?: string
  rule?: string
  adopted?: boolean
  choice?: number
}
export interface Graph {
  schema?: number
  regionLabels?: Record<string, string>
  favlists?: { title: string; count: number; isPublic?: boolean }[]
  clusters?: {
    id?: string
    name: string
    region: string
    side: Source['side']
    size: number
    medianAgeYears: number | null
    staleness: number
  }[]
  sources: Source[]
  insights: Insight[]
  prompts: string[]
  builtAt: string
  provenance: string[]
  warnings: string[]
}

export interface BrainHighlight {
  nodeIds: string[]
  domains: string[]
  clusters: string[]
  focusedId?: string | null
}

export interface Citation {
  rank: number
  id: string
  title: string
  url: string
  origin: Source['origin']
  domain: string
  cluster: string
  quote: string
  stance: string
}
export interface ChatAnswer {
  answer: string
  citations: Citation[]
  keyTakeaways: string[]
  followUps: string[]
}
export interface ChatTurn {
  key: number
  question: string
  result?: ChatAnswer
  evidence?: Source[] // Source snapshots for restoring pins after the graph changes.
  error?: string
}

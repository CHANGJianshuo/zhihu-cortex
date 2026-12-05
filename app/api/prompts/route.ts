import type { NextRequest } from 'next/server'
import { json, session } from '@/lib/server/session'
import { interleaveQuestionTitles } from '@/lib/prompt-titles'
import { Zhihu, locked } from '@/lib/zhihu'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const s = session(req)
  if (!s) return json({ error: '请先连接知乎账号' }, 401)
  try {
    const api = new Zhihu(s.user.uid, s.token)
    const items = await locked('prompts:' + s.user.uid, async () => {
      const [hot, recommended] = await Promise.allSettled([
        api.data('/api/v1/content/hot_list', { Limit: 15 }, 3600000),
        api.data(
          '/api/v1/user/question_recommendations',
          { Count: 10 },
          3600000,
        ),
      ])
      if (hot.status === 'rejected' && recommended.status === 'rejected')
        throw Error('热榜与推荐暂时不可用')
      return interleaveQuestionTitles(
        hot.status === 'fulfilled' && Array.isArray(hot.value?.Items)
          ? hot.value.Items
          : [],
        recommended.status === 'fulfilled' &&
          Array.isArray(recommended.value?.Items)
          ? recommended.value.Items
          : [],
      ).slice(0, 4)
    })
    return json({ items })
  } catch {
    return json({ error: '暂时无法获取知乎问题，请稍后重试。' }, 502)
  }
}

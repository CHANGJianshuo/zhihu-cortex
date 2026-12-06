import type { Metadata } from 'next'
import './globals.css'
export const metadata: Metadata = {
  title: '知屿 · 个人知识脑图 | ZhiCortex',
  description: '将知乎收藏整理成三维知识脑图，对照观点分歧、复核时效，发现跨界关联。',
}
export default function Layout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  )
}

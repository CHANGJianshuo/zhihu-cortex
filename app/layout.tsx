import type { Metadata } from 'next'
import './globals.css'
export const metadata: Metadata = {
  title: '知屿 · 第二皮层 | ZhiCortex',
  description: '从真实知乎经验中发现观点成立的边界。',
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

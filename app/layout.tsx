import type { Metadata } from 'next'
import './globals.css'
export const metadata: Metadata = {
  title: 'MindScope',
  description: '基于知乎收藏的个人脑图及知识管理助手',
}
export default function Layout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html:
          "try{document.documentElement.dataset.theme=localStorage.getItem('zhicortex_theme')==='dark'?'dark':'light'}catch{}",
        }} />
      </head>
      <body>{children}</body>
    </html>
  )
}

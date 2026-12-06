'use client'
import { useState, type ClipboardEvent } from 'react'
import { parseOAuthPaste } from '../lib/oauth-paste'

export function OAuthForm({ configured, savedAppId, callbackUrl, busy, login }: {
  configured: boolean; savedAppId: string; callbackUrl: string; busy: boolean
  login: (appId?: string, appKey?: string) => void
}) {
  const [appId, setId] = useState(savedAppId), [appKey, setKey] = useState('')
  const [message, setMessage] = useState(''), [copied, setCopied] = useState(false)
  const url = callbackUrl || (typeof window !== 'undefined' ? window.location.origin : '') + '/api/auth/zhihu/callback'
  function apply(text: string) {
    const parsed = parseOAuthPaste(text)
    if (parsed.appId) setId(parsed.appId)
    if (parsed.appKey) setKey(parsed.appKey)
    return Boolean(parsed.appId || parsed.appKey)
  }
  function paste(e: ClipboardEvent<HTMLInputElement>) {
    if (apply(e.clipboardData.getData('text'))) e.preventDefault()
  }
  const fields = <form className="oauth-form" onSubmit={e => { e.preventDefault(); login(appId.trim(), appKey.trim()) }}>
    <button className="btn" type="button" onClick={async () => {
      try { setMessage(apply(await navigator.clipboard.readText()) ? '已填入应用凭证' : '请复制完整凭证，或直接粘贴到输入框。') }
      catch { setMessage('请直接在下方输入框粘贴凭证。') }
    }}>从剪贴板一键粘贴</button>
    <label>App ID<input required value={appId} maxLength={256} autoComplete="off" onPaste={paste} onChange={e => setId(e.target.value)} /></label>
    <label>App Key<input required type="password" value={appKey} maxLength={512} autoComplete="off" onPaste={paste} onChange={e => setKey(e.target.value)} /></label>
    <button className="btn blue" disabled={busy || !appId.trim() || !appKey.trim()}>保存并前往知乎授权</button>
  </form>
  return <div className="oauth-steps">
    <h3>Step 1 · 知乎登录回调地址</h3>
    <div className="callback-copy"><input readOnly aria-label="知乎登录回调地址" value={url} onFocus={e=>e.target.select()} />
      <button className="btn" onClick={async () => {
        try { await navigator.clipboard.writeText(url); setCopied(true) }
        catch { setMessage('请选择上方回调地址并手动复制。'); document.querySelector<HTMLInputElement>('.callback-copy input')?.select() }
      }}>{copied ? '已复制' : '复制地址'}</button></div>
    <p>前往<a href="https://www.zhihu.com/hackathon?activity_code=zhihu_hackathon_2026_p3" target="_blank" rel="noreferrer">知乎黑客松【编辑项目】</a>填入上方回调地址，点击【查看分配的三方应用的 APP_ID 和 KEY】→【复制全部】粘贴到下方。</p>
    <h3>Step 2 · 应用凭证（支持「复制全部」一键粘贴）</h3>
    {configured ? <><p>当前已配置 App ID：{savedAppId}</p>
      <button className="btn blue w-full" disabled={busy} onClick={() => login()}>直接前往知乎授权登录</button>
      <details><summary>更新应用凭证</summary>{fields}</details></> : fields}
    {message && <p role="status">{message}</p>}
  </div>
}

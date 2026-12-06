export function parseOAuthPaste(text: string): { appId?: string; appKey?: string } {
  const values: { appId?: string; appKey?: string } = {}
  for (const match of text.matchAll(/\bAPP_(ID|KEY)\s*[:：=]\s*([^\s,;]+)/gi)) {
    values[match[1].toUpperCase() === 'ID' ? 'appId' : 'appKey'] = match[2]
  }
  if (!Object.keys(values).length) {
    const lines = text.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    if (lines.length === 2 && lines.every(s => /^\S+$/.test(s)))
      return { appId: lines[0], appKey: lines[1] }
  }
  return values
}

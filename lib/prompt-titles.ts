export function interleaveQuestionTitles(
  hot: { Title?: unknown }[],
  recommended: { Title?: unknown }[],
) {
  const titles = new Set<string>()
  for (let i = 0; i < Math.max(hot.length, recommended.length); i++) {
    for (const item of [hot[i], recommended[i]]) {
      const title =
        typeof item?.Title === 'string'
          ? item.Title.replace(/<[^>]+>/g, '').trim()
          : ''
      if (title) titles.add(title)
    }
  }
  return [...titles]
}

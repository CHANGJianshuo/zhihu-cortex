const stop = new Set(
  "如何 为什么 一个 可以 什么 怎么 哪些 这个 现在 还是 的人 时候 一些 什么样 我们 他们 这些 知乎".split(
    " ",
  ),
);
const memo = new Map<string, Set<string>>();
export function grams(text: string) {
  const hit = memo.get(text);
  if (hit) return hit;
  const out = new Set<string>();
  for (const token of text.toLowerCase().match(/[a-z\d]+|[\u3400-\u9fff]+/g) ??
    []) {
    if (/^[a-z\d]/.test(token)) out.add(token);
    else
      for (let i = 1; i < token.length; i++) {
        const part = token.slice(i - 1, i + 1);
        if (!stop.has(part)) out.add(part);
      }
  }
  if (memo.size > 20000) memo.clear();
  memo.set(text, out);
  return out;
}
export function overlap(a: Set<string>, b: Set<string>) {
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  let n = 0;
  for (const t of small) if (big.has(t)) n++;
  return n / Math.sqrt(Math.max(1, a.size * b.size));
}
export const affinity = (a: string, b: string) => overlap(grams(a), grams(b));

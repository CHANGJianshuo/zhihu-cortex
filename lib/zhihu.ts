import { setTimeout as wait } from "node:timers/promises";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const cacheRoot = path.join(process.cwd(), ".runtime_cache");
export const zhidaModel = "zhida-thinking-1p5";
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function scope(uid: string) {
  if (uid !== "host") return path.join(cacheRoot, hash(uid));
  const secret = process.env.ZHIHU_ACCESS_SECRET;
  if (!secret) throw new Error("服务器缺少知乎开放平台凭证");
  return path.join(cacheRoot, hash("host\0" + secret));
}
export const delay = (milliseconds: number, signal?: AbortSignal) =>
  wait(milliseconds, undefined, { signal });

export async function readCache<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
export async function writeCache(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + "." + randomUUID();
  await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
  await rename(temp, file);
}
type Params = Record<string, string | number>;
type Row = Record<string, any>;
export type { Row };

/** Read complete JSON objects without treating braces in reasoning or strings as delimiters. */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const starts = /<think>|\{/gi;
  let first: Record<string, unknown> | null = null;
  let match: RegExpExecArray | null;
  while ((match = starts.exec(raw))) {
    if (match[0] !== "{") {
      const rest = raw.slice(starts.lastIndex);
      const tags = /<\/?think>/gi;
      let depth = 1;
      let end: RegExpExecArray | null;
      while ((end = tags.exec(rest))) {
        depth += end[0][1] === "/" ? -1 : 1;
        if (!depth) break;
      }
      // Some responses omit the closing tag and introduce the answer with a fence.
      const boundary = end ?? /```(?:json)?[ \t]*\r?\n/i.exec(rest);
      if (!boundary) break;
      starts.lastIndex += boundary.index + boundary[0].length;
      continue;
    }
    let depth = 1,
      quoted = false;
    for (let i = starts.lastIndex; i < raw.length; i++) {
      const c = raw[i];
      if (quoted && c === "\\") {
        i++;
        continue;
      }
      if (c === '"') quoted = !quoted;
      else if (!quoted && c === "{") depth++;
      else if (!quoted && c === "}" && --depth === 0) {
        try {
          const object = JSON.parse(raw.slice(match.index, i + 1)) as Record<
            string,
            unknown
          >;
          if (Array.isArray(object.items)) return object;
          first ??= object;
          starts.lastIndex = i + 1;
        } catch {
          // A prose brace can surround the actual payload. Try the next opening.
        }
        break;
      }
    }
  }
  return first;
}

export class Zhihu {
  paths = new Set<string>();
  calls = 0;
  constructor(
    readonly uid: string,
    readonly token?: string,
    readonly signal?: AbortSignal,
  ) {}
  private deadline(ms: number) {
    const timeout = AbortSignal.timeout(ms);
    return this.signal ? AbortSignal.any([this.signal, timeout]) : timeout;
  }
  private headers() {
    const secret = process.env.ZHIHU_ACCESS_SECRET;
    if (!secret) throw new Error("服务器缺少知乎开放平台凭证");
    return {
      Authorization: "Bearer " + secret,
      "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
      "Content-Type": "application/json",
      ...(this.token ? { "X-OAuth-Token": this.token } : {}),
    };
  }
  async data(
    endpoint: string,
    params: Params = {},
    ttl = 0,
    body?: Row,
  ): Promise<any> {
    const url = new URL(endpoint, "https://developer.zhihu.com");
    Object.entries(params).forEach(([k, v]) =>
      url.searchParams.set(k, String(v)),
    );
    this.paths.add(endpoint);
    const file = path.join(
      scope(this.uid),
      "requests",
      hash(url.href + JSON.stringify(body ?? null)) + ".json",
    );
    if (ttl) {
      const old = await readCache<{ at: number; data: unknown }>(file);
      if (old && Date.now() - old.at < ttl) return old.data;
    }
    for (let i = 0; ; i++) {
      const res = await fetch(url, {
        headers: this.headers(),
        signal: this.deadline(30000),
        cache: "no-store",
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      if ((res.status === 429 || res.status >= 500) && i < 2) {
        await delay(1100 * 2 ** i, this.signal);
        continue;
      }
      if (!res.ok) throw new Error(endpoint + " HTTP " + res.status);
      // Preserve exact identifiers before JSON parses them as IEEE doubles.
      const raw = (await res.text()).replace(
        /("(?:UrlToken|ContentID|ContentToken|ID|uid)"\s*:\s*)(\d{15,})(?=[,}\s])/gi,
        '$1"$2"',
      );
      const out = JSON.parse(raw);
      if (
        (Number(out.Code) === 30001 ||
          /second limit/i.test(String(out.Message))) &&
        i < 4
      ) {
        await delay(1150 * (i + 1), this.signal);
        continue;
      }
      if (Number(out.Code) !== 0)
        throw new Error(
          endpoint +
            " 平台返回 " +
            out.Code +
            " " +
            String(out.Message ?? "").slice(0, 150),
        );
      if (ttl) await writeCache(file, { at: Date.now(), data: out.Data });
      return out.Data;
    }
  }
  async pages(endpoint: string, params: Params = {}, limit = 50) {
    const result: Row[] = [];
    let offset = 0;
    const seen = new Set<number>();
    const pages = new Set<string>();
    for (;;) {
      if (seen.has(offset)) throw new Error(endpoint + " 游标重复，分页未完成");
      seen.add(offset);
      const data = await this.data(endpoint, {
        ...params,
        Offset: offset,
        Limit: limit,
      });
      const rows: Row[] = data?.Items ?? [];
      const pageHash = hash(
        JSON.stringify(
          rows.map((r) => r.Url ?? r.UrlToken ?? r.ContentToken ?? r),
        ),
      );
      if (rows.length && pages.has(pageHash))
        throw new Error(endpoint + " 上游重复返回相同页");
      pages.add(pageHash);
      result.push(...rows);
      if (
        data.Paging?.IsEnd ||
        !rows.length ||
        (!data.Paging?.NextOffset && rows.length < limit)
      )
        break;
      const next = Number(data.Paging?.NextOffset ?? offset + rows.length);
      if (!Number.isSafeInteger(next) || next <= offset)
        throw new Error(endpoint + " 翻页游标无效");
      offset = next;
    }
    return result;
  }
  async model(
    prompt: string,
    budget: { left: number },
    retries = true,
    validate?: (parsed: unknown) => boolean,
  ): Promise<unknown> {
    const endpoint = "/v1/chat/completions";
    this.paths.add(endpoint);
    const file = path.join(
      scope(this.uid),
      "inference",
      hash(zhidaModel + prompt) + ".json",
    );
    const old = await readCache(file);
    if (old !== null && (!validate || validate(old))) return old;
    return locked("model", async () => {
      this.signal?.throwIfAborted();
      const raced = await readCache(file);
      if (raced !== null && (!validate || validate(raced))) return raced;
      const ledgerFile = path.join(cacheRoot, "model-usage.json");
      for (let attempt = 0; attempt < 3; attempt++) {
        const today = new Date(Date.now() + 8 * 3600000)
          .toISOString()
          .slice(0, 10);
        const ledger = await readCache<{
          date: string;
          count: number;
          last: number;
        }>(ledgerFile);
        const used = ledger?.date === today ? ledger.count : 0;
        if (budget.left <= 0 || used >= 100)
          throw new Error("本次推演或今日直答配额已用尽");
        await delay(Math.max(0, (ledger?.last ?? 0) + 22000 - Date.now()), this.signal);
        await writeCache(ledgerFile, {
          date: today,
          count: used + 1,
          last: Date.now(),
        });
        budget.left--;
        this.calls++;
        const resp = await fetch("https://developer.zhihu.com" + endpoint, {
          method: "POST",
          headers: this.headers(),
          cache: "no-store",
          signal: this.deadline(120000),
          body: JSON.stringify({
            model: zhidaModel,
            messages: [{ role: "user", content: prompt }],
            stream: false,
          }),
        });
        if (resp.status === 429) {
          const live = await this.data("/api/v1/quota");
          const modelQuota =
            Array.isArray(live) &&
            live.find((r: Row) => r.APIID === "zhida_openai");
          if (modelQuota && Number(modelQuota.RemainingQuota) <= 0)
            throw new Error("知乎平台今日直答配额已耗尽");
        }
        const canRetry =
          retries && budget.left > 0 && used + 1 < 100 && attempt < 2;
        if ((resp.status === 429 || resp.status >= 500) && canRetry) {
          await delay(resp.status === 429 ? 61000 : 3250 * 2 ** attempt, this.signal);
          continue;
        }
        if (!resp.ok) throw new Error("直答 HTTP " + resp.status);
        const json = await resp.json();
        const content = String(json.choices?.[0]?.message?.content ?? "");
        const parsed = extractJsonObject(content);
        if (!parsed) {
          if (canRetry) continue;
          throw new Error("直答未返回结构化结果");
        }
        if (validate && !validate(parsed)) {
          if (canRetry) continue;
          return parsed;
        }
        await writeCache(file, parsed);
        return parsed;
      }
      throw new Error("直答重试次数已用尽");
    });
  }
}
// One queue across route bundles, workers and the local build CLI.
export async function locked<T>(
  name: string,
  work: () => Promise<T>,
): Promise<T> {
  await mkdir(cacheRoot, { recursive: true, mode: 0o700 });
  const file = path.join(cacheRoot, hash(name) + ".flock");
  // Linux releases advisory locks even after SIGKILL. The child's stdin pipe
  // remains open exactly as long as this process owns the critical section.
  const owner = spawn(
    "flock",
    ["-x", file, "sh", "-c", "echo ready; cat >/dev/null"],
    {
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  const closed = new Promise<void>((resolve) =>
    owner.once("close", () => resolve()),
  );
  await new Promise<void>((resolve, reject) => {
    owner.once("error", reject);
    owner.once("exit", (code) =>
      reject(new Error("无法取得本地缓存锁：" + String(code))),
    );
    owner.stdout.once("data", () => resolve());
  });
  try {
    return await work();
  } finally {
    owner.stdin.end();
    await closed;
  }
}

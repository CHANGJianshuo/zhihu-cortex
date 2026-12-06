import { setTimeout as wait } from "node:timers/promises";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { access, constants, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const serverless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const temporaryRoot = path.join(os.tmpdir(), "mindscope-cache");
export const cacheRoot = process.env.MINDSCOPE_CACHE_DIR?.trim() ||
  (serverless ? temporaryRoot : path.join(/* turbopackIgnore: true */ process.cwd(), ".runtime_cache"));
export const zhidaModel = "zhida-thinking-1p5";
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function scope(uid: string) {
  if (uid !== "host") return path.join(cacheRoot, hash(uid));
  const secret = process.env.ZHIHU_ACCESS_SECRET;
  return path.join(cacheRoot, hash("host\0" + (secret ?? "")));
}
export const delay = (milliseconds: number, signal?: AbortSignal) =>
  wait(milliseconds, undefined, { signal });

const temporaryFile = (file: string) => path.join(temporaryRoot, path.relative(cacheRoot, file));
function permissionError(error: unknown) {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "EROFS" || code === "EACCES";
}
let temporaryWrites = false;
async function writableFile<T>(file: string, operation: (target: string) => Promise<T>) {
  if (!temporaryWrites) {
    try {
      return await operation(file);
    } catch (error) {
      if (!permissionError(error) || path.resolve(cacheRoot) === temporaryRoot) throw error;
      temporaryWrites = true;
    }
  }
  return operation(temporaryFile(file));
}
async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
let rootProbe: Promise<void> | undefined;
export async function readCache<T>(file: string): Promise<T | null> {
  if (!temporaryWrites && path.resolve(cacheRoot) !== temporaryRoot) {
    // A fresh worker must also find updates written over a read-only cache.
    rootProbe ??= writableFile(cacheRoot, async (root) => {
      await mkdir(root, { recursive: true, mode: 0o700 });
      await access(root, constants.W_OK);
    }).catch((error) => { rootProbe = undefined; throw error; });
    await rootProbe;
  }
  if (temporaryWrites) {
    const saved = await readJson<T>(temporaryFile(file));
    if (saved !== null) return saved;
  }
  try {
    return await readJson<T>(file);
  } catch (error) {
    if (permissionError(error)) return readJson<T>(temporaryFile(file));
    throw error;
  }
}
export async function writeCache(file: string, value: unknown) {
  await writableFile(file, async (target) => {
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    const temp = target + "." + randomUUID();
    await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
    await rename(temp, target);
  });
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

export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
) {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (;;) {
        const index = next++;
        if (index >= items.length) return;
        out[index] = await fn(items[index], index);
      }
    }),
  );
  return out;
}
// Space actual launches, including retries, without holding the gate during the HTTP round trip.
let launchGate = Promise.resolve();
let nextLaunch = 0;
function pace(signal?: AbortSignal) {
  const turn = launchGate.then(async () => {
    signal?.throwIfAborted();
    const pause = nextLaunch - Date.now();
    if (pause > 0) await delay(pause, signal);
    nextLaunch = Date.now() + 355;
  });
  launchGate = turn.catch(() => {});
  return turn;
}

export async function untilAbort<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort!: () => void;
  const expired = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
  try { return await Promise.race([task, expired]); }
  finally { signal.removeEventListener("abort", abort); }
}

const modelSlots = new Set<Promise<void>>();
async function withModelSlot<T>(work: () => Promise<T>, signal?: AbortSignal) {
  while (modelSlots.size >= 4) {
    const available = Promise.race(modelSlots);
    await (signal ? untilAbort(available, signal) : available);
  }
  signal?.throwIfAborted();
  let release!: () => void;
  const slot = new Promise<void>(resolve => { release = resolve; });
  modelSlots.add(slot);
  try { return await work(); }
  finally { modelSlots.delete(slot); release(); }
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
      const turn = pace(this.signal);
      await (this.signal ? untilAbort(turn, this.signal) : turn);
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
        i < 12
      ) {
        await delay(1050, this.signal);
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
  async pages(endpoint: string, params: Params = {}, limit = 50,
    onPage?: (loaded: number, total: number | undefined, page: Row[]) => void, maxItems = 6000) {
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(maxItems) || maxItems < 0)
      throw new Error("分页参数无效");
    if (!maxItems) return [];
    const fetchPage = (offset: string | number, size = limit) =>
      this.data(endpoint, { ...params, Offset: offset, Limit: size });
    const first = await fetchPage(0, Math.min(limit, maxItems));
    const total = Number(first?.Paging?.Totals) || undefined;
    let loaded = 0;
    const seenPages = new Set<string>();
    function accept(data: Row, size: number): Row[] {
      const rows: Row[] = (data?.Items ?? []).slice(0, size);
      if (rows.length) {
        const key = hash(JSON.stringify(rows.map(r => r.Url ?? r.UrlToken ?? r.ContentToken ?? r)));
        if (seenPages.has(key)) throw new Error(endpoint + " 上游重复返回相同页");
        seenPages.add(key);
      }
      loaded += rows.length;
      onPage?.(loaded, total, rows);
      return rows;
    }
    const result = accept(first, maxItems);
    if (!result.length || loaded >= maxItems) return result;
    if (total !== undefined && Number.isSafeInteger(total) && total > limit &&
        (Number(first.Paging?.NextOffset) === limit || total > result.length)) {
      // Totals counts offset slots, including deleted posts. A short slice can still have successors.
      const end = Math.min(total, maxItems);
      const offsets = Array.from({ length: Math.ceil((end - limit) / limit) }, (_, i) => (i + 1) * limit);
      const emptyOffsets = new Set<number>();
      let stopScheduling = false;
      let failure: unknown;
      const pages = await mapLimit(offsets, 3, async start => {
        if (failure || stopScheduling) return [];
        try {
          const size = Math.min(limit, end - start);
          const data = await fetchPage(start, size);
          if (failure) return [];
          const rows = accept(data, size);
          if (!rows.length) {
            emptyOffsets.add(start);
            if (emptyOffsets.has(start - limit) || emptyOffsets.has(start + limit)) stopScheduling = true;
          }
          return rows;
        } catch (error) { failure = error; return []; }
      });
      if (failure) throw failure;
      for (const page of pages) result.push(...page);
      return result;
    }
    let last = first;
    let offset: number | string = 0;
    const visited = new Set<string>([String(offset)]);
    while (loaded < maxItems && !last.Paging?.IsEnd) {
      const cursor = last.Paging?.NextOffset;
      if (!cursor && last.Items.length < limit && (!total || loaded >= total)) break;
      const next: string | number | undefined = cursor || (typeof offset === "number" ? offset + last.Items.length : undefined);
      if (next == null || (typeof next === "number" && (!Number.isSafeInteger(next) || next < 0)) || visited.has(String(next))) throw new Error(endpoint + " 游标重复，分页未完成");
      visited.add(String(next));
      offset = next;
      const size = Math.min(limit, maxItems - loaded);
      last = await fetchPage(next, size);
      const rows = accept(last, size);
      result.push(...rows);
      if (!rows.length) break;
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
    return withModelSlot(() => locked("inference:" + file, async () => {
      this.signal?.throwIfAborted();
      const raced = await readCache(file);
      if (raced !== null && (!validate || validate(raced))) return raced;
      const ledgerFile = path.join(cacheRoot, "model-usage.json");
      for (let attempt = 0; attempt < 3; attempt++) {
        const used = await locked("model-usage", async () => {
          this.signal?.throwIfAborted();
          const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
          const ledger = await readCache<{ date: string; count: number }>(ledgerFile);
          const used = ledger?.date === today ? ledger.count : 0;
          if (budget.left <= 0 || used >= 100) throw new Error("本次推演或今日直答配额已用尽");
          await writeCache(ledgerFile, { date: today, count: used + 1, last: Date.now() });
          budget.left--;
          return used;
        }, this.signal);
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
    }, this.signal), this.signal);
  }
}
const instanceLocks = new Map<string, Promise<void>>();
export async function locked<T>(
  name: string,
  work: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  // A function instance owns its /tmp and may not provide the flock executable.
  if (serverless) {
    const previous = instanceLocks.get(name) ?? Promise.resolve();
    const result = previous.then(() => { signal?.throwIfAborted(); return work(); });
    const done = result.then(() => {}, () => {});
    instanceLocks.set(name, done);
    try {
      return await (signal ? untilAbort(result, signal) : result);
    } finally {
      void done.then(() => { if (instanceLocks.get(name) === done) instanceLocks.delete(name); });
    }
  }
  const file = await writableFile(path.join(cacheRoot, hash(name) + ".flock"), async (target) => {
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await access(path.dirname(target), constants.W_OK);
    return target;
  });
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
  const acquired = new Promise<void>((resolve, reject) => {
    owner.once("error", reject);
    owner.once("exit", (code) =>
      reject(new Error("无法取得本地缓存锁：" + String(code))),
    );
    owner.stdout.once("data", () => resolve());
  });
  let ownsLock = false;
  try {
    if (signal) await untilAbort(acquired, signal);
    else await acquired;
    ownsLock = true;
    signal?.throwIfAborted();
    return await work();
  } finally {
    if (!ownsLock && signal?.aborted) owner.kill();
    owner.stdin.end();
    await closed;
  }
}

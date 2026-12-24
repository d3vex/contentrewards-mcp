// Client HTTP poli pour contentrewards.com : un seul hôte, cache court,
// concurrence limitée, respect de Retry-After. Pas de cookies, pas d'auth.

export const BASE_URL = "https://contentrewards.com";
const USER_AGENT = "contentrewards-mcp/0.1 (local MCP client)";
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CONCURRENCY = 4;
const TIMEOUT_MS = 15_000;

// Chemins interdits par robots.txt (et inutiles ici).
const DISALLOWED = [/^\/api\//, /^\/c\/api\//, /^\/share\//, /^\/dev\//];

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type CacheEntry = { at: number; body: string; contentType: string };
const cache = new Map<string, CacheEntry>();

let active = 0;
const queue: Array<() => void> = [];
async function acquire(): Promise<void> {
  if (active < MAX_CONCURRENCY) {
    active++;
    return;
  }
  await new Promise<void>((resolve) => queue.push(resolve));
  active++;
}
function release(): void {
  active--;
  queue.shift()?.();
}

/** Transforme un chemin ou une URL en URL absolue sur contentrewards.com, ou lève une erreur. */
export function toSiteUrl(pathOrUrl: string): URL {
  const url = new URL(pathOrUrl, BASE_URL);
  if (url.protocol !== "https:" || url.hostname !== "contentrewards.com") {
    throw new Error(`URL refusée : seul https://contentrewards.com est autorisé (${url.href}).`);
  }
  if (DISALLOWED.some((re) => re.test(url.pathname))) {
    throw new Error(`Chemin refusé (robots.txt) : ${url.pathname}`);
  }
  return url;
}

export async function getText(pathOrUrl: string, opts: { noCache?: boolean } = {}): Promise<CacheEntry> {
  const url = toSiteUrl(pathOrUrl);
  const key = url.href;
  const hit = cache.get(key);
  if (!opts.noCache && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit;

  await acquire();
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { "user-agent": USER_AGENT, accept: "text/markdown, application/json, text/plain, */*" },
          redirect: "follow",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (err) {
        // Erreur réseau ou timeout : une seule relance après 1 s.
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        throw new Error(`Réseau : ${url.pathname} injoignable (${(err as Error).message})`);
      }
      const body = await res.text();
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get("retry-after") ?? "1") || 1;
        if (attempt === 0 && retryAfter <= 10) {
          await new Promise((r) => setTimeout(r, retryAfter * 1000));
          continue;
        }
      }
      if (!res.ok) {
        throw new HttpError(res.status, `HTTP ${res.status} sur ${url.pathname}: ${body.slice(0, 300)}`);
      }
      const entry = { at: Date.now(), body, contentType: res.headers.get("content-type") ?? "" };
      cache.set(key, entry);
      return entry;
    }
    throw new Error(`Échec après relance sur ${url.pathname}`);
  } finally {
    release();
  }
}

/** Récupère la version Markdown d'une page (le site sert `<page>.md`). */
export async function getMarkdown(path: string): Promise<string> {
  const url = toSiteUrl(path);
  let p = url.pathname.replace(/\/$/, "");
  if (p === "") p = "/index";
  if (!p.endsWith(".md")) p += ".md";
  const { body, contentType } = await getText(p + url.search);
  if (!contentType.includes("markdown") && !contentType.includes("text/plain")) {
    throw new HttpError(404, `Pas de version Markdown pour ${url.pathname} (reçu ${contentType}).`);
  }
  return body;
}

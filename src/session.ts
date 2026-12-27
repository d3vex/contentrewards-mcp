// Session connectée à contentrewards.com via un profil Chromium dédié.
//
// L'API privée (/api/<service>/…) s'authentifie par des cookies httpOnly posés
// à la connexion Google, et le site les renouvelle lui-même. Plutôt que de copier
// un jeton (qui expire), on garde un profil Chromium propre au MCP :
//   1. `npm run login` ouvre ce profil, l'utilisateur se connecte avec Google ;
//   2. le serveur relance ce profil en headless et appelle l'API avec fetch()
//      depuis une page du site, donc avec les cookies et le renouvellement du site.
// Aucun jeton n'est lu, copié ni écrit par ce code.

import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page } from "playwright-core";

export class AuthError extends Error {}

/** Dossier du projet (là où lancer `npm run login`). */
export const PROJECT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
export const LOGIN_HINT = `lancer \`npm run login\` dans ${PROJECT_DIR}`;

/** Dossier de données de l'utilisateur, selon le système. */
function dataDir(): string {
  if (process.platform === "win32") return process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support");
  return process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share");
}

export const PROFILE_DIR = process.env.CR_PROFILE_DIR ?? join(dataDir(), "contentrewards-mcp", "profile");

/** Emplacements habituels de Chrome, Chromium, Brave et Edge. */
function browserCandidates(): string[] {
  if (process.platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ];
  }
  if (process.platform === "win32") {
    const roots = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(
      (r): r is string => Boolean(r),
    );
    const rel = [
      "Google\\Chrome\\Application\\chrome.exe",
      "Chromium\\Application\\chrome.exe",
      "BraveSoftware\\Brave-Browser\\Application\\brave.exe",
      "Microsoft\\Edge\\Application\\msedge.exe",
    ];
    return roots.flatMap((r) => rel.map((x) => join(r, x)));
  }
  return [
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/brave-browser",
    "/usr/bin/microsoft-edge",
    "/snap/bin/chromium",
  ];
}

/** Navigateur à utiliser : CR_CHROME_PATH, sinon le premier trouvé. */
export function chromePath(): string {
  const forced = process.env.CR_CHROME_PATH;
  if (forced) return forced;
  const found = browserCandidates().find((p) => existsSync(p));
  if (!found) {
    throw new AuthError(
      "Aucun navigateur Chrome/Chromium trouvé. Installe Chrome ou Chromium, ou indique son chemin dans la variable CR_CHROME_PATH.",
    );
  }
  return found;
}
const ORIGIN = "https://contentrewards.com";
const IDLE_CLOSE_MS = 2 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 30_000;

export class ApiError extends Error {
  status: number;
  code: string | undefined;
  fields: unknown;
  constructor(status: number, code: string | undefined, message: string, fields?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

let ctx: BrowserContext | null = null;
let page: Page | null = null;
let starting: Promise<Page> | null = null;
let idleTimer: NodeJS.Timeout | null = null;

function touch(): void {
  if (idleTimer) clearTimeout(idleTimer);
  // Fermer après inactivité libère le profil (sinon `npm run login` ne peut pas l'ouvrir).
  idleTimer = setTimeout(() => void closeSession(), IDLE_CLOSE_MS);
  idleTimer.unref();
}

export async function closeSession(): Promise<void> {
  const c = ctx;
  ctx = null;
  page = null;
  starting = null;
  if (c) await c.close().catch(() => {});
}

async function getPage(): Promise<Page> {
  touch();
  if (page && !page.isClosed()) return page;
  if (starting) return starting;
  starting = (async () => {
    if (!existsSync(PROFILE_DIR)) {
      throw new AuthError(`Pas encore connecté : ${LOGIN_HINT}, puis se connecter avec Google.`);
    }
    try {
      ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
        executablePath: chromePath(),
        headless: true,
        // Même magasin de clés que `npm run login`, sinon les cookies chiffrés sont illisibles.
        args: ["--password-store=basic"],
      });
    } catch (e) {
      const msg = (e as Error).message;
      if (/ProcessSingleton|SingletonLock|already in use/i.test(msg)) {
        throw new AuthError("Le profil est déjà utilisé par un autre processus : la fenêtre de `npm run login`, ou une autre session Claude Code qui utilise ce MCP (le navigateur se libère après 2 min sans appel). Ferme-la ou attends, puis réessaie.");
      }
      throw e;
    }
    const p = ctx.pages()[0] ?? (await ctx.newPage());
    await p.goto(`${ORIGIN}/c/campaigns`, { waitUntil: "domcontentloaded", timeout: REQUEST_TIMEOUT_MS });
    page = p;
    return p;
  })();
  try {
    return await starting;
  } catch (e) {
    await closeSession();
    throw e;
  } finally {
    starting = null;
  }
}

type RawResponse = { status: number; text: string };

async function rawFetch(p: Page, method: string, path: string, body?: unknown): Promise<RawResponse> {
  return p.evaluate(
    async ({ method, path, body, timeout }) => {
      const res = await fetch(path, {
        method,
        credentials: "include",
        headers: body === undefined ? { accept: "application/json" } : { accept: "application/json", "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
      return { status: res.status, text: await res.text() };
    },
    { method, path, body, timeout: REQUEST_TIMEOUT_MS },
  );
}

export type Query = Record<string, string | number | boolean | undefined>;

/** Appelle l'API privée : `service` = campaign, submission, user, ledger… */
export async function api<T = unknown>(method: string, service: string, route: string, opts: { query?: Query; json?: unknown; envelope?: boolean } = {}): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) qs.set(k, String(v));
  const path = `/api/${service}${route}${qs.size ? `?${qs}` : ""}`;

  let p = await getPage();
  let res = await rawFetch(p, method, path, opts.json);
  if (res.status === 401) {
    // Recharger une page de l'app laisse le site renouveler la session, puis on réessaie une fois.
    await p.goto(`${ORIGIN}/c/campaigns`, { waitUntil: "domcontentloaded", timeout: REQUEST_TIMEOUT_MS });
    p = await getPage();
    res = await rawFetch(p, method, path, opts.json);
    if (res.status === 401) {
      await closeSession();
      throw new AuthError(`Session expirée : ${LOGIN_HINT}, puis se reconnecter avec Google.`);
    }
  }

  let parsed: { success?: boolean; data?: unknown; error?: { code?: string; message?: string; fields?: unknown } } | null = null;
  try {
    parsed = res.text ? JSON.parse(res.text) : {};
  } catch {
    throw new ApiError(res.status, undefined, `Réponse non JSON (${res.status}) sur ${method} ${path}: ${res.text.slice(0, 200)}`);
  }
  if (res.status >= 400 || parsed?.success === false) {
    const err = parsed?.error;
    throw new ApiError(res.status, err?.code, `${method} ${path} → ${res.status} ${err?.code ?? ""} ${err?.message ?? ""}`.trim(), err?.fields);
  }
  if (opts.envelope) return parsed as T;
  return (parsed && "data" in parsed ? parsed.data : parsed) as T;
}

/** Description des cookies du site sans leurs valeurs : nom, expiration, httpOnly. */
export async function cookieSummary(): Promise<Array<{ name: string; domain: string; httpOnly: boolean; expires: string }>> {
  await getPage();
  const cookies = await ctx!.cookies(ORIGIN);
  return cookies.map((c) => ({
    name: c.name,
    domain: c.domain,
    httpOnly: c.httpOnly,
    expires: c.expires > 0 ? new Date(c.expires * 1000).toISOString() : "session",
  }));
}

export function ensureProfileDir(): void {
  mkdirSync(PROFILE_DIR, { recursive: true });
}

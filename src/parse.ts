// Analyse des pages Markdown servies par contentrewards.com.
// Format observé le 2026-12-24 (voir docs/reverse-engineering.md).

export type LinkItem = { title: string; url: string; id?: string };

export type PlatformRate = {
  platform: string;
  ratePer1k: number | null;
  minPayout: number | null;
  maxPayout: number | null;
  raw: string;
};

export type Campaign = {
  id: string;
  url: string;
  title: string;
  summary: string;
  updated: string | null;
  campaign: string | null;
  brand: string | null;
  brandUrl: string | null;
  status: string | null;
  payoutModel: string | null;
  rate: string | null;
  maxRatePer1k: number | null;
  platforms: string[];
  budget: number | null;
  budgetLeft: number | null;
  launched: string | null;
  categories: string[];
  rates: PlatformRate[];
  payoutTiming: string | null;
  extraSections: Record<string, string>;
};

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Retire les échappements Markdown (`\|`, `\[`, `\&`…). */
export function unescapeMd(s: string): string {
  return s.replace(/\\([\\`*_{}\[\]()#+\-.!|&<>~"'$])/g, "$1").trim();
}

export function parseMoney(s: string | undefined | null): number | null {
  if (!s) return null;
  const m = s.match(/\$\s?([\d,]+(?:\.\d+)?)/);
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

export function campaignIdFrom(s: string): string | null {
  return s.match(UUID_RE)?.[0].toLowerCase() ?? null;
}

/** Liens de liste `- [Titre](<url>)` d'une page. */
export function parseLinkList(md: string): LinkItem[] {
  const out: LinkItem[] = [];
  const re = /^\s*-\s+\[(.+?)\]\(<?([^)>\s]+)>?\)/gm;
  for (const m of md.matchAll(re)) {
    const url = m[2];
    const id = campaignIdFrom(url) ?? undefined;
    out.push({ title: unescapeMd(m[1]), url, ...(id ? { id } : {}) });
  }
  return out;
}

/** Découpe un document en sections `## Titre` -> contenu. */
export function sections(md: string): { head: string; byTitle: Map<string, string> } {
  const parts = md.split(/^##\s+/m);
  const head = parts.shift() ?? "";
  const byTitle = new Map<string, string>();
  for (const p of parts) {
    const nl = p.indexOf("\n");
    const title = unescapeMd(nl === -1 ? p : p.slice(0, nl));
    byTitle.set(title, nl === -1 ? "" : p.slice(nl + 1).trim());
  }
  return { head, byTitle };
}

/** Lignes `- Clé: valeur` d'une section. */
export function keyValues(body: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of body.split("\n")) {
    const m = line.match(/^\s*-\s+([^:]+):\s*(.*)$/);
    if (m) map.set(m[1].trim().toLowerCase(), m[2].trim());
  }
  return map;
}

export function parseHeader(md: string): { title: string; url: string | null; updated: string | null; summary: string } {
  const { head } = sections(md);
  const title = unescapeMd(head.match(/^#\s+(.+)$/m)?.[1] ?? "");
  const url = head.match(/^URL:\s*(\S+)/m)?.[1] ?? null;
  const updated = head.match(/^Updated:\s*(\S+)/m)?.[1] ?? null;
  const summary = head
    .split("\n")
    .filter((l) => l.trim() && !/^(#|URL:|Updated:|Publisher:|\s*-\s+\[)/.test(l))
    .join("\n")
    .trim();
  return { title, url, updated, summary: unescapeMd(summary) };
}

function parseRateLine(platform: string, raw: string): PlatformRate {
  return {
    platform,
    ratePer1k: /per 1,000 views/i.test(raw) ? parseMoney(raw.split(";")[0]) : null,
    minPayout: parseMoney(raw.match(/min payout ([^;]+)/i)?.[1]),
    maxPayout: parseMoney(raw.match(/max payout ([^;]+)/i)?.[1]),
    raw: unescapeMd(raw),
  };
}

export function parseCampaign(md: string, id: string): Campaign {
  const header = parseHeader(md);
  const { byTitle } = sections(md);
  const terms = keyValues(byTitle.get("Campaign terms") ?? "");
  const brandRaw = terms.get("brand") ?? null;
  const brandLink = brandRaw?.match(/\[(.+?)\]\(<?([^)>\s]+)>?\)/);

  const rates: PlatformRate[] = [];
  for (const [k, v] of keyValues(byTitle.get("Rates by platform") ?? "")) {
    rates.push(parseRateLine(k.replace(/\b\w/g, (c) => c.toUpperCase()), v));
  }
  const perView = rates.map((r) => r.ratePer1k).filter((n): n is number => n !== null);
  const termsRate = terms.get("rate") ?? null;

  const known = new Set(["Campaign terms", "Rates by platform", "Payout timing"]);
  const extraSections: Record<string, string> = {};
  for (const [t, body] of byTitle) if (!known.has(t)) extraSections[t] = body;

  const list = (s: string | undefined) => (s ? s.split(",").map((x) => unescapeMd(x)).filter(Boolean) : []);

  return {
    id,
    url: header.url ?? `https://contentrewards.com/c/campaigns/${id}`,
    title: header.title,
    summary: header.summary,
    updated: header.updated,
    campaign: terms.has("campaign") ? unescapeMd(terms.get("campaign")!) : null,
    brand: brandLink ? unescapeMd(brandLink[1]) : brandRaw ? unescapeMd(brandRaw) : null,
    brandUrl: brandLink?.[2] ?? null,
    status: terms.get("status") ?? null,
    payoutModel: terms.get("payout model") ?? null,
    rate: termsRate ? unescapeMd(termsRate) : null,
    maxRatePer1k: perView.length ? Math.max(...perView) : /per 1,000 views/i.test(termsRate ?? "") ? parseMoney(termsRate) : null,
    platforms: list(terms.get("platforms")),
    budget: parseMoney(terms.get("budget")),
    budgetLeft: parseMoney(terms.get("budget left (estimate)")),
    launched: terms.get("launched") ?? null,
    categories: list(terms.get("categories")),
    rates,
    payoutTiming: byTitle.has("Payout timing") ? unescapeMd(byTitle.get("Payout timing")!) : null,
    extraSections,
  };
}

/** Extrait les `<loc>` d'un sitemap XML. */
export function parseSitemap(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
}

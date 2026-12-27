#!/usr/bin/env node
// Serveur MCP local (stdio) pour contentrewards.com, en lecture seule.
// Source des données : les pages Markdown publiques, les sitemaps et la
// recherche documentée /.well-known/search. Voir docs/reverse-engineering.md.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { getMarkdown, getText, HttpError } from "./http.ts";
import { registerAccountTools } from "./account.ts";
import { closeSession } from "./session.ts";
import {
  type Campaign,
  campaignIdFrom,
  parseCampaign,
  parseHeader,
  parseLinkList,
  parseSitemap,
  sections,
} from "./parse.ts";

export const HUBS = ["all", "clipping", "ugc", "tiktok", "youtube", "instagram", "x", "high-paying", "music"] as const;
type Hub = (typeof HUBS)[number];

const READ_ONLY = { readOnlyHint: true, openWorldHint: true, idempotentHint: true } as const;

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] };
}
function fail(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text" as const, text: `Erreur : ${msg}` }], isError: true };
}

// ---------- accès aux données ----------

export async function listHub(hub: Hub): Promise<{ title: string; summary: string; figures: string | null; campaigns: { id: string; title: string; url: string }[] }> {
  if (hub === "all") {
    const { body } = await getText("/sitemap-campaigns.xml");
    const campaigns = parseSitemap(body)
      .map((url) => ({ id: campaignIdFrom(url), url }))
      .filter((c): c is { id: string; url: string } => c.id !== null)
      .map((c) => ({ ...c, title: "" }));
    return { title: "Toutes les campagnes indexées (sitemap)", summary: "", figures: null, campaigns };
  }
  const md = await getMarkdown(`/c/discover/${hub}`);
  const header = parseHeader(md);
  const { byTitle } = sections(md);
  const seen = new Set<string>();
  const campaigns = parseLinkList(md)
    .filter((l): l is { id: string; title: string; url: string } => !!l.id)
    .filter((l) => (seen.has(l.id) ? false : (seen.add(l.id), true)))
    .map(({ id, title, url }) => ({ id, title, url }));
  return { title: header.title, summary: header.summary, figures: byTitle.get("Campaign figures") ?? null, campaigns };
}

export async function fetchCampaign(idOrUrl: string): Promise<Campaign> {
  const id = campaignIdFrom(idOrUrl);
  if (!id) throw new Error(`Identifiant de campagne invalide : ${idOrUrl} (UUID attendu).`);
  const md = await getMarkdown(`/c/campaigns/${id}`);
  return parseCampaign(md, id);
}

function compact(c: Campaign) {
  return {
    id: c.id,
    title: c.campaign ?? c.title,
    brand: c.brand,
    status: c.status,
    payoutModel: c.payoutModel,
    rate: c.rate,
    maxRatePer1k: c.maxRatePer1k,
    platforms: c.platforms,
    budget: c.budget,
    budgetLeft: c.budgetLeft,
    launched: c.launched,
    categories: c.categories,
    url: c.url,
  };
}

// ---------- serveur ----------

export function buildServer(): McpServer {
  const server = new McpServer(
    { name: "contentrewards", version: "0.2.0" },
    {
      instructions:
        "Accès à contentrewards.com (marketplace de campagnes de clipping/UGC payées aux vues). " +
        "Commence par list_campaigns ou find_campaigns, puis get_campaign pour le détail. search_site répond aux questions sur le fonctionnement (paiements, frais). " +
        "Les montants sont avant frais ; le brief de la campagne sur le site fait foi. " +
        "Outils connectés (compte de l'utilisateur) : account_status, my_campaigns, campaign_details, browse_campaigns_live, my_submissions, my_social_accounts, my_earnings. " +
        "Actions sur le compte (join_campaign, apply_to_campaign, submit_clip, leave_campaign, delete_my_submission) : toujours obtenir l'accord explicite de l'utilisateur avant de passer confirm=true. " +
        "Si la session manque ou a expiré, l'utilisateur doit lancer `npm run login` dans /code/agent_ia/mcp/contentrewards.",
    },
  );

  server.registerTool(
    "search_site",
    {
      title: "Rechercher dans le contenu public",
      description:
        "Recherche plein texte officielle de Content Rewards (FAQ, tarifs, guides, articles). Renvoie des extraits sourcés en Markdown. " +
        "N'inclut pas les campagnes individuelles : utiliser find_campaigns pour ça. Limite : 30 requêtes/minute.",
      inputSchema: {
        q: z.string().min(1).max(200).describe("Question ou mots-clés, en anglais de préférence"),
        limit: z.number().int().min(1).max(5).default(5),
      },
      annotations: READ_ONLY,
    },
    async ({ q, limit }) => {
      try {
        const params = new URLSearchParams({ q, limit: String(limit) });
        const { body } = await getText(`/.well-known/search?${params}`, { noCache: false });
        return ok(body);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "list_campaigns",
    {
      title: "Lister les campagnes d'une catégorie",
      description:
        "Liste les campagnes ouvertes d'un hub Discover (id, titre, URL) avec les chiffres agrégés du hub quand ils existent. " +
        "hub='all' renvoie tous les identifiants du sitemap (sans titre).",
      inputSchema: {
        hub: z.enum(HUBS).default("clipping").describe("Catégorie Discover"),
        limit: z.number().int().min(1).max(1000).default(50),
        offset: z.number().int().min(0).default(0),
      },
      annotations: READ_ONLY,
    },
    async ({ hub, limit, offset }) => {
      try {
        const res = await listHub(hub);
        return ok({
          hub,
          title: res.title,
          summary: res.summary || undefined,
          figures: res.figures ?? undefined,
          total: res.campaigns.length,
          offset,
          campaigns: res.campaigns.slice(offset, offset + limit),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "get_campaign",
    {
      title: "Détail d'une campagne",
      description:
        "Termes complets d'une campagne : marque, statut, modèle de paiement, taux par plateforme (par 1 000 vues, min/max par clip), budget et budget restant estimé, catégories, calendrier de paiement.",
      inputSchema: {
        id: z.string().describe("UUID de la campagne ou son URL contentrewards.com/c/campaigns/…"),
        include_markdown: z.boolean().default(false).describe("Joindre la page Markdown brute"),
      },
      annotations: READ_ONLY,
    },
    async ({ id, include_markdown }) => {
      try {
        const c = await fetchCampaign(id);
        if (!include_markdown) return ok(c);
        const md = await getMarkdown(`/c/campaigns/${c.id}`);
        return ok({ ...c, markdown: md });
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) return fail(`Campagne introuvable (${id}). Elle est peut-être terminée.`);
        return fail(e);
      }
    },
  );

  server.registerTool(
    "find_campaigns",
    {
      title: "Trouver des campagnes selon des critères",
      description:
        "Parcourt un hub, lit le détail de chaque campagne (max_scan pages, 4 en parallèle, cache 5 min) et filtre par plateforme, taux minimal, budget restant, catégorie ou mot-clé. " +
        "Trié par taux décroissant par défaut. Plus max_scan est grand, plus c'est lent.",
      inputSchema: {
        hub: z.enum(HUBS).default("high-paying"),
        platform: z.string().optional().describe("TikTok, Instagram, YouTube, X, Facebook"),
        min_rate_per_1k: z.number().min(0).optional().describe("Taux minimal en $ pour 1 000 vues sur la plateforme demandée (ou la meilleure)"),
        min_budget_left: z.number().min(0).optional().describe("Budget restant estimé minimal en $"),
        category: z.string().optional().describe("Catégorie, ex. Technology, Music, Gaming"),
        keyword: z.string().optional().describe("Mot présent dans le titre, la marque ou le résumé"),
        accepting_only: z.boolean().default(true).describe("Seulement les campagnes qui acceptent des clips"),
        sort: z.enum(["rate", "budget_left", "launched"]).default("rate"),
        max_scan: z.number().int().min(1).max(150).default(40),
        limit: z.number().int().min(1).max(100).default(15),
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      try {
        const hub = await listHub(args.hub);
        const ids = hub.campaigns.slice(0, args.max_scan).map((c) => c.id);
        const settled = await Promise.allSettled(ids.map((id) => fetchCampaign(id)));
        const campaigns = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
        const errors = settled.length - campaigns.length;

        const plat = args.platform?.toLowerCase();
        const rateFor = (c: Campaign) =>
          plat ? (c.rates.find((r) => r.platform.toLowerCase().startsWith(plat))?.ratePer1k ?? null) : c.maxRatePer1k;
        const kw = args.keyword?.toLowerCase();

        const filtered = campaigns.filter((c) => {
          if (args.accepting_only && !/accepting/i.test(c.status ?? "")) return false;
          if (plat && !c.platforms.some((p) => p.toLowerCase().startsWith(plat))) return false;
          if (args.min_rate_per_1k !== undefined && (rateFor(c) ?? -1) < args.min_rate_per_1k) return false;
          if (args.min_budget_left !== undefined && (c.budgetLeft ?? -1) < args.min_budget_left) return false;
          if (args.category && !c.categories.some((x) => x.toLowerCase().includes(args.category!.toLowerCase()))) return false;
          if (kw && ![c.title, c.campaign, c.brand, c.summary].some((s) => s?.toLowerCase().includes(kw))) return false;
          return true;
        });

        const key = {
          rate: (c: Campaign) => rateFor(c) ?? -1,
          budget_left: (c: Campaign) => c.budgetLeft ?? -1,
          launched: (c: Campaign) => (c.launched ? Date.parse(c.launched) || 0 : 0),
        }[args.sort];
        filtered.sort((a, b) => key(b) - key(a));

        return ok({
          hub: args.hub,
          scanned: campaigns.length,
          failed: errors,
          availableInHub: hub.campaigns.length,
          matched: filtered.length,
          results: filtered.slice(0, args.limit).map((c) => ({ ...compact(c), rateOnPlatform: plat ? rateFor(c) : undefined })),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "get_page",
    {
      title: "Lire une page publique en Markdown",
      description:
        "Renvoie la version Markdown d'une page de contentrewards.com : /faqs, /pricing, /pricing/creators, /creators, /about, /terms, " +
        "/articles/clipping-pay-rate-index (indice hebdo des taux), /articles/clipping-campaign-benchmarks, /c/discover, etc.",
      inputSchema: {
        path: z.string().describe("Chemin (ex. /faqs) ou URL complète sur contentrewards.com"),
        max_chars: z.number().int().min(500).max(200_000).default(40_000),
      },
      annotations: READ_ONLY,
    },
    async ({ path, max_chars }) => {
      try {
        const md = await getMarkdown(path);
        return ok(md.length > max_chars ? `${md.slice(0, max_chars)}\n\n[… tronqué à ${max_chars} caractères sur ${md.length}]` : md);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "list_articles",
    {
      title: "Lister les articles",
      description: "Liste les articles publiés (sitemap), filtrables par mot dans l'URL. Lire un article avec get_page.",
      inputSchema: {
        query: z.string().optional().describe("Mot à chercher dans le slug, ex. tiktok, gta, pay"),
        limit: z.number().int().min(1).max(500).default(50),
      },
      annotations: READ_ONLY,
    },
    async ({ query, limit }) => {
      try {
        const { body } = await getText("/sitemap-articles.xml");
        const q = query?.toLowerCase();
        const articles = parseSitemap(body)
          .filter((u) => /\/articles\/./.test(u))
          .map((url) => ({ slug: url.split("/articles/")[1], path: new URL(url).pathname, url }))
          .filter((a) => !q || a.slug.toLowerCase().includes(q));
        return ok({ total: articles.length, articles: articles.slice(0, limit) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  registerAccountTools(server);
  return server;
}

const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (isMain) {
  const transport = new StdioServerTransport();
  await buildServer().connect(transport);
  const shutdown = () => void closeSession().finally(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.stdin.on("close", shutdown);
  console.error("contentrewards MCP prêt (stdio)");
}

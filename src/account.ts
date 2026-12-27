// Outils connectés : compte, campagnes rejointes, détail complet, soumissions,
// inscription, candidature, soumission de clip. Routes relevées le 2026-12-24
// dans le client API du site (voir docs/reverse-engineering.md).

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { api, ApiError, AuthError, cookieSummary } from "./session.ts";

// Les réponses de l'API sont du JSON non typé.
type J = any;

const READ = { readOnlyHint: true, openWorldHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}
function fail(e: unknown) {
  let text: string;
  if (e instanceof AuthError) text = `Connexion requise : ${e.message}`;
  else if (e instanceof ApiError) text = `Erreur API : ${e.message}${e.fields ? `\nChamps : ${JSON.stringify(e.fields)}` : ""}`;
  else text = `Erreur : ${e instanceof Error ? e.message : String(e)}`;
  return { content: [{ type: "text" as const, text }], isError: true };
}
const NEEDS_CONFIRM =
  "Action non effectuée. Elle modifie le compte Content Rewards de l'utilisateur : décris-lui exactement ce qui va être fait, obtiens son accord explicite, puis rappelle avec confirm=true.";

const cents = (v: unknown) => (typeof v === "number" ? Math.round(v) / 100 : null);
const UUID = z.string().regex(/[0-9a-f-]{36}/i, "UUID attendu");
const uuidOf = (s: string) => s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] ?? s;

let meCache: { id: string; username: string } | null = null;
async function me(): Promise<{ id: string; username: string }> {
  if (meCache) return meCache;
  const u = await api<J>("GET", "user", "/users/me");
  meCache = { id: u.id, username: u.username ?? u.userHandle };
  return meCache;
}

/** Parcourt une liste paginée par curseur (pagination.nextCursor). */
async function paginate(service: string, route: string, query: Record<string, string | number | boolean | undefined>, maxPages = 5): Promise<J[]> {
  const rows: J[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const res = await apiWithPagination(service, route, { ...query, cursor });
    rows.push(...res.data);
    cursor = res.nextCursor ?? undefined;
    if (!cursor) break;
  }
  return rows;
}

async function apiWithPagination(service: string, route: string, query: Record<string, string | number | boolean | undefined>) {
  const env = await api<J>("GET", service, route, { query, envelope: true });
  const data = Array.isArray(env?.data) ? env.data : [];
  return { data: data as J[], nextCursor: (env?.pagination?.nextCursor ?? undefined) as string | undefined };
}

function summarizeCampaign(c: J) {
  const metrics = c.metrics ?? {};
  return {
    id: c.id,
    name: c.name,
    status: c.status,
    joined: c.joined,
    brand: c.organization?.name ?? c.organizationName ?? null,
    type: c.type,
    requiresApplication: c.requiresApplication,
    // Dans la config, budget et taux sont en centimes.
    rates: (c.configuration?.payoutModel ?? []).map((p: J) => ({
      platform: p.platform,
      ratePer1k: cents(p.rate),
      minPayout: cents(p.minPayout),
      maxPayout: cents(p.maxPayout),
    })),
    budget: cents(c.configuration?.budget ?? c.budgetCents),
    spent: cents(metrics.budgetSpentCents),
    creators: metrics.creatorCount ?? null,
    totalViews: metrics.totalViews ?? null,
    launchDate: c.launchDate ?? null,
    statusChangedAt: c.statusChangedAt ?? null,
    url: `https://contentrewards.com/c/campaigns/${c.id}`,
  };
}

async function optional<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof ApiError && [403, 404].includes(e.status)) return null;
    throw e;
  }
}

export function registerAccountTools(server: McpServer): void {
  server.registerTool(
    "account_status",
    {
      title: "État de la connexion",
      description:
        "Vérifie la session Content Rewards du MCP : utilisateur connecté, compteurs de soumissions, et cookies de session (noms et dates d'expiration, jamais les valeurs). " +
        "Si la session manque ou a expiré, dire à l'utilisateur de lancer `npm run login` dans /code/agent_ia/mcp/contentrewards.",
      inputSchema: {},
      annotations: READ,
    },
    async () => {
      try {
        meCache = null;
        const user = await me();
        const [counts, cookies] = await Promise.all([optional(api<J>("GET", "submission", "/submissions/counts")), cookieSummary()]);
        return ok({ connected: true, user, submissionCounts: counts, cookies });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "my_campaigns",
    {
      title: "Mes campagnes",
      description:
        "Campagnes de l'utilisateur, classées : `active` (rejointes et actives), `inactive` (rejointes mais en pause, terminées…), " +
        "`left` (campagnes où il a soumis des clips mais qu'il ne suit plus), `applications` (candidatures et leur statut).",
      inputSchema: {
        scope: z.enum(["all", "active", "inactive", "left", "applications"]).default("all"),
      },
      annotations: READ,
    },
    async ({ scope }) => {
      try {
        const want = (s: string) => scope === "all" || scope === s;
        const joined = await paginate("campaign", "/campaigns", { joined: "true", limit: 100 });
        const out: Record<string, unknown> = {};
        if (want("active")) out.active = joined.filter((c) => c.status === "active").map(summarizeCampaign);
        if (want("inactive")) out.inactive = joined.filter((c) => c.status !== "active").map(summarizeCampaign);
        if (want("left")) {
          const subs = await paginate("submission", "/submissions", { limit: 100 }, 5);
          const joinedIds = new Set(joined.map((c) => c.id));
          const left = new Map<string, { id: string; name: string; submissions: number }>();
          for (const s of subs) {
            if (joinedIds.has(s.campaignId)) continue;
            const e = left.get(s.campaignId) ?? { id: s.campaignId, name: s.campaignName, submissions: 0 };
            e.submissions++;
            left.set(s.campaignId, e);
          }
          out.left = [...left.values()];
        }
        if (want("applications")) {
          const apps = await api<J>("GET", "campaign", "/campaigns/applications/me");
          out.applications = (apps.applications ?? []).map((a: J) => ({
            applicationId: a.id,
            campaignId: a.campaignId,
            campaign: a.campaign?.name,
            status: a.status,
            appliedAt: a.createdAt,
            reviewedAt: a.reviewedAt,
            socialAccountIds: a.socialAccountIds,
          }));
        }
        return ok(out);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "campaign_details",
    {
      title: "Détail complet d'une campagne",
      description:
        "Tout ce que montre la page d'une campagne une fois connecté : description, brief et consignes, exigences de légende et de contenu, règles, " +
        "matériel de référence, taux par plateforme, budget et dépenses, conditions de paiement personnelles, avertissement de la marque, " +
        "et exemples : les meilleurs clips (lien du post, vidéo, vues) et les meilleurs gains. Marche aussi pour une campagne non rejointe.",
      inputSchema: {
        campaign_id: z.string().describe("UUID de la campagne ou son URL"),
        include_examples: z.boolean().default(true),
      },
      annotations: READ,
    },
    async ({ campaign_id, include_examples }) => {
      try {
        const id = uuidOf(campaign_id);
        const [detail, card, terms, disclaimer] = await Promise.all([
          api<J>("GET", "campaign", `/campaigns/${id}`),
          optional(api<J>("GET", "campaign", `/campaigns/discover/${id}`, { query: { ownRows: "true" } })),
          optional(api<J>("GET", "submission", `/campaigns/${id}/my-payout-terms`)),
          optional(api<J>("GET", "campaign", `/campaigns/${id}/disclaimers/live`)),
        ]);
        const cfg = detail.configuration ?? {};
        const metrics = { ...(card?.metrics ?? {}), ...(detail.metrics ?? {}) };
        return ok({
          ...summarizeCampaign(detail),
          description: detail.description,
          canSubmit: detail.access?.canSubmit ?? null,
          brief: {
            guidelines: cfg.content?.guidelines ?? null,
            contentTypes: cfg.content?.contentTypes?.map((x: J) => x.name) ?? card?.contentTypes ?? null,
            categories: cfg.content?.contentCategories?.map((x: J) => x.name) ?? null,
            creatorTypes: cfg.creator?.creatorTypes?.map((x: J) => x.name) ?? null,
            requirement: cfg.requirement ?? null,
            rules: cfg.rules ?? null,
            contentRequirements: card?.contentRequirements ?? null,
            application: cfg.application ?? null,
          },
          referenceMaterial: cfg.referenceMaterial ?? card?.referenceMaterials ?? [],
          rates: card?.payouts?.length ? card.payouts.map((p: J) => ({
            platform: p.platform,
            payoutType: p.payoutType,
            ratePer1k: cents(p.rateCents),
            minPayout: cents(p.minPayoutCents),
            maxPayout: cents(p.maxPayoutCents),
          })) : summarizeCampaign(detail).rates,
          budget: {
            total: cents(cfg.budget ?? card?.budgetCents),
            spent: cents(metrics.budgetSpentCents),
            paidOut: cents(metrics.paidOutCents),
            progressPct: typeof metrics.budgetProgressBps === "number" ? metrics.budgetProgressBps / 100 : null,
          },
          stats: {
            creators: metrics.creatorCount ?? null,
            approvedClips: metrics.approvedSubmissionCount ?? null,
            totalViews: metrics.totalViews ?? null,
          },
          fee: cfg.fee ?? null,
          feeSchedule: detail.feeSchedule ?? null,
          myPayoutTerms: terms
            ? {
                model: terms.model,
                reviewHours: terms.reviewHours,
                terms: (terms.terms ?? []).map((t: J) => ({
                  platform: t.platform,
                  ratePer1k: cents(t.rateCents),
                  minPayout: cents(t.minPayoutCents),
                  maxPayout: cents(t.maxPayoutCents),
                })),
                timing: terms.timing,
              }
            : null,
          disclaimer: disclaimer && Object.keys(disclaimer).length ? disclaimer : null,
          examples: include_examples
            ? {
                topClips: (metrics.topClips ?? []).map((c: J) => ({
                  rank: c.rank,
                  title: c.title,
                  platform: c.platform,
                  views: c.totalViews,
                  postUrl: c.postUrl,
                  videoUrl: c.videoUrl,
                  thumbnailUrl: c.thumbnailUrl,
                  username: c.username,
                })),
                topEarners: (metrics.topEarners ?? []).map((t: J) => ({
                  rank: t.rank,
                  username: t.username,
                  earned: cents(t.earnedCents),
                  views: t.totalViews,
                })),
              }
            : undefined,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "browse_campaigns_live",
    {
      title: "Parcourir Discover (connecté)",
      description:
        "Liste Discover vue par le compte connecté, avec taux, budget, plateformes, nombre de créateurs et si la campagne demande une candidature. " +
        "Pour le détail d'une campagne : campaign_details.",
      inputSchema: {
        limit: z.number().int().min(1).max(100).default(30),
        cursor: z.string().optional(),
      },
      annotations: READ,
    },
    async ({ limit, cursor }) => {
      try {
        const res = await apiWithPagination("campaign", "/campaigns/discover", { limit, cursor });
        return ok({
          nextCursor: res.nextCursor ?? null,
          campaigns: res.data.map((c: J) => ({
            id: c.id,
            name: c.name,
            brand: c.organizationName,
            status: c.status,
            platforms: c.platforms,
            payoutType: c.payoutType,
            ratePer1k: { min: cents(c.cpmMinRateCents), max: cents(c.cpmMaxRateCents) },
            budget: cents(c.budgetCents),
            spent: cents(c.metrics?.budgetSpentCents),
            creators: c.metrics?.creatorCount,
            requiresApplication: c.requiresApplication,
            categories: c.categories?.map((x: J) => x.name),
          })),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "my_submissions",
    {
      title: "Mes soumissions",
      description: "Clips soumis par l'utilisateur : campagne, statut, statut de revue, post, date. Filtrable par campagne.",
      inputSchema: {
        campaign_id: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(30),
        cursor: z.string().optional(),
      },
      annotations: READ,
    },
    async ({ campaign_id, limit, cursor }) => {
      try {
        const res = await apiWithPagination("submission", "/submissions", {
          limit,
          cursor,
          campaignId: campaign_id ? uuidOf(campaign_id) : undefined,
        });
        // L'API ignore campaignId : on filtre aussi ici.
        const wanted = campaign_id ? uuidOf(campaign_id) : null;
        const rows = wanted ? res.data.filter((s: J) => s.campaignId === wanted) : res.data;
        return ok({
          nextCursor: res.nextCursor ?? null,
          submissions: rows.map((s: J) => ({
            id: s.id,
            campaignId: s.campaignId,
            campaign: s.campaignName,
            status: s.status,
            reviewStatus: s.reviewStatus,
            flagged: s.flagged,
            brandRejected: s.brandRejected,
            createdAt: s.createdAt,
            post: s.socialMediaPost
              ? {
                  platform: s.socialMediaPost.platform,
                  url: s.socialMediaPost.url ?? s.socialMediaPost.postUrl,
                  views: s.socialMediaPost.views ?? s.socialMediaPost.viewCount,
                  publishedAt: s.socialMediaPost.publishedAt,
                }
              : null,
          })),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "my_social_accounts",
    {
      title: "Mes comptes sociaux liés",
      description: "Comptes TikTok, Instagram, YouTube… liés au profil. Leurs `id` servent pour apply_to_campaign ; un clip doit être posté depuis l'un d'eux.",
      inputSchema: {},
      annotations: READ,
    },
    async () => {
      try {
        const { id } = await me();
        const res = await api<J>("GET", "user", "/social-media-accounts", { query: { userId: id } });
        return ok({
          accounts: (res.socialMediaAccounts ?? []).map((a: J) => ({
            id: a.id,
            platform: a.platform,
            username: a.username,
            displayName: a.displayName,
            status: a.status,
            followers: a.followers,
            profileUrl: a.profileUrl,
          })),
          pendingVerifications: res.pendingVerifications ?? [],
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "my_earnings",
    {
      title: "Mes gains",
      description: "Historique des paiements créateur (récent ou complet) et compteurs de soumissions.",
      inputSchema: { window: z.enum(["recent", "full"]).default("recent") },
      annotations: READ,
    },
    async ({ window }) => {
      try {
        const [history, counts] = await Promise.all([
          api<J>("GET", "submission", "/payouts/creator-history", { query: { window } }),
          optional(api<J>("GET", "submission", "/submissions/counts")),
        ]);
        return ok({ history, submissionCounts: counts });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---------- actions qui écrivent ----------

  server.registerTool(
    "join_campaign",
    {
      title: "Rejoindre une campagne",
      description:
        "Inscrit l'utilisateur à une campagne ouverte. Si la campagne demande une candidature (requiresApplication), utiliser apply_to_campaign. " +
        "Exige confirm=true après accord explicite de l'utilisateur.",
      inputSchema: { campaign_id: z.string(), confirm: z.boolean().default(false) },
      annotations: WRITE,
    },
    async ({ campaign_id, confirm }) => {
      if (!confirm) return ok({ done: false, message: NEEDS_CONFIRM });
      try {
        const id = uuidOf(campaign_id);
        const res = await api<J>("POST", "campaign", `/campaigns/${id}/join`);
        const after = await api<J>("GET", "campaign", `/campaigns/${id}`);
        return ok({ done: true, joined: after.joined, campaign: after.name, response: res });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "apply_to_campaign",
    {
      title: "Candidater à une campagne",
      description:
        "Envoie une candidature pour une campagne qui l'exige, avec les comptes sociaux choisis (ids de my_social_accounts). " +
        "Champs supplémentaires éventuels dans `extra` (ex. motivation) : en cas d'erreur de validation, l'API renvoie les champs attendus. " +
        "Exige confirm=true après accord explicite de l'utilisateur.",
      inputSchema: {
        campaign_id: z.string(),
        social_account_ids: z.array(UUID).min(1),
        extra: z.record(z.string(), z.unknown()).optional(),
        confirm: z.boolean().default(false),
      },
      annotations: WRITE,
    },
    async ({ campaign_id, social_account_ids, extra, confirm }) => {
      if (!confirm) return ok({ done: false, message: NEEDS_CONFIRM });
      try {
        const id = uuidOf(campaign_id);
        const res = await api<J>("POST", "campaign", `/campaigns/${id}/apply`, { json: { socialAccountIds: social_account_ids, ...extra } });
        return ok({ done: true, response: res });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "submit_clip",
    {
      title: "Soumettre un clip",
      description:
        "Soumet un post déjà publié (lien TikTok, Instagram, YouTube, X ou Facebook) à une campagne rejointe. Le post doit venir d'un compte lié " +
        "(my_social_accounts) et n'avoir jamais été soumis. Vérifier d'abord les exigences avec campaign_details (légende, mentions, son). " +
        "Exige confirm=true après accord explicite de l'utilisateur.",
      inputSchema: {
        campaign_id: z.string(),
        url: z.string().url(),
        confirm: z.boolean().default(false),
      },
      annotations: WRITE,
    },
    async ({ campaign_id, url, confirm }) => {
      if (!confirm) return ok({ done: false, message: NEEDS_CONFIRM });
      try {
        const res = await api<J>("POST", "submission", "/submissions", { json: { campaignId: uuidOf(campaign_id), url } });
        return ok({ done: true, submission: res });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "leave_campaign",
    {
      title: "Quitter une campagne",
      description: "Désinscrit l'utilisateur d'une campagne. Exige confirm=true après accord explicite de l'utilisateur.",
      inputSchema: { campaign_id: z.string(), confirm: z.boolean().default(false) },
      annotations: DESTRUCTIVE,
    },
    async ({ campaign_id, confirm }) => {
      if (!confirm) return ok({ done: false, message: NEEDS_CONFIRM });
      try {
        const res = await api<J>("DELETE", "campaign", `/campaigns/${uuidOf(campaign_id)}/join`);
        return ok({ done: true, response: res });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "delete_my_submission",
    {
      title: "Supprimer une de mes soumissions",
      description: "Retire une soumission de l'utilisateur (id de my_submissions). Irréversible. Exige confirm=true après accord explicite.",
      inputSchema: { submission_id: UUID, confirm: z.boolean().default(false) },
      annotations: DESTRUCTIVE,
    },
    async ({ submission_id, confirm }) => {
      if (!confirm) return ok({ done: false, message: NEEDS_CONFIRM });
      try {
        const res = await api<J>("DELETE", "submission", `/submissions/${submission_id}/own`);
        return ok({ done: true, response: res });
      } catch (e) {
        return fail(e);
      }
    },
  );
}

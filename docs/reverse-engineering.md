# Rétro-ingénierie de contentrewards.com (2026-12-24)

Méthode inspirée de REA (analyse statique des bundles JS d'un site) et de
Reverse API Engineer / RAE (capture du trafic navigateur en HAR, puis génération
d'un client). Ici l'analyse statique a suffi pour la partie publique.

## Architecture observée

- Deux apps Next.js (Turbopack) derrière CloudFront / OpenNext :
  - site marketing à `/` (bundles `/_next/static/chunks/*`) ;
  - app créateurs/marques à `/c/` (bundles `/c/_next/static/chunks/*`).
- CMS : Sanity (`cdn.sanity.io`, projet `d3i8jodu`). Médias : `cdn.contentrewards.com`.
- Auth et paiements : Whop (`*.apps.whop.com`, `whop.com/experiences/`).
- Données connectées : rendues côté serveur (RSC) et **server actions** Next.js,
  pas d'API REST publique.

## Surface publique utilisée par le MCP

| Source | Usage |
| --- | --- |
| `GET /.well-known/search?q=&limit=1..5` | recherche officielle, Markdown, 30 req/min/IP, `Retry-After` sur 429/503 |
| `GET <page>.md` | version Markdown de toute page publique (`/faqs.md`, `/c/discover/clipping.md`, `/c/campaigns/<uuid>.md`…) |
| `GET /c/discover/<hub>.md` | hubs : clipping, ugc, tiktok, youtube, instagram, x, high-paying, music |
| `GET /sitemap-{pages,articles,hubs,campaigns}.xml` | inventaire |
| `GET /llms.txt` | présentation pour les agents |

Format d'une campagne (`/c/campaigns/<uuid>.md`) : en-tête `# titre`, `URL:`,
`Updated:`, puis sections `## Campaign terms` (lignes `- Clé: valeur`),
`## Rates by platform` (`- TikTok: $2.00 per 1,000 views; min payout $2.00; max payout $500.00`),
`## Payout timing`. Montants avant frais.

## Interdits / limites respectés

- `robots.txt` interdit `/api/`, `/share/`, `/dev/`, `/home`, `/onboarding`… : le
  client refuse ces chemins (`src/http.ts`).
- Un seul hôte autorisé, pas de cookies, cache 5 min, 4 requêtes en parallèle max.

## Endpoints internes vus dans les bundles (non utilisés)

- `/api/geo`, `/api/beacon`, `/api/leads/intake`, `/api/share/report/…`
- `/c/api/identity/<id>`, `/c/api/discover-pages/claim`, `/c/api/app-version`, `/c/api/beacon`
- Server actions (nom → rôle supposé) : `refreshSession`, `signOutAction`,
  `listIdentityAccounts`, `startIdentityConnection`, `getIdentityLinkOutcome`,
  `joinBrandDiscordsAction`, `listAutoJoinServersAction`, `setDiscordAutoJoinAction`,
  `getAppealEligibilityAction`, `getAppealStandingAction`, `setMarketingOptIn`,
  `setPartnerCodeLanding`, `setViewAsCreator`, `getMyAccountDeletion`, `keepMyAccount`, `commitLocale`.
  Leurs identifiants changent à chaque déploiement : inutilisables de façon stable.

## Piste v2 : partie connectée (soumissions, gains, rejoindre une campagne)

Non faite : elle demande une session du compte de l'utilisateur. Procédure prévue
(mode « manual » de RAE) :

1. `uv tool install "reverse-api-engineer[manual]"` puis `playwright install chromium`.
2. Lancer `reverse-api-engineer`, mode manual, se connecter soi-même, parcourir
   dashboard, campagne rejointe, soumission, gains ; fermer la fenêtre.
3. Le HAR (`~/.reverse-api/runs/…/recording.har`, ignoré par git) montre les
   appels RSC et server actions réels. En tirer des outils, avec la session lue
   dans un `.env` local, jamais dans le code ni le vault.
4. Les actions qui écrivent (soumettre un clip, rejoindre) restent à confirmer
   par l'utilisateur à chaque appel.

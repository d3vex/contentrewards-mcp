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

## Partie connectée (v0.2, cartographiée le 2026-12-24 dans Chrome connecté)

### Authentification

- Connexion Google → session portée par des **cookies httpOnly** sur `contentrewards.com`.
  Ils ne sont pas lisibles par le JavaScript de la page (et l'extension Claude in Chrome
  refuse de les lire, à juste titre). Le `cr_session` du localStorage n'est qu'un
  identifiant d'analytics, pas un jeton.
- Le navigateur appelle l'API en **relatif**, `/api/<service>/…`, avec les cookies.
  Côté serveur, le proxy ajoute `Authorization: Bearer <jeton>` vers les services internes
  (on voit `L(token) => {headers:{Authorization:`Bearer ${token}`}}` dans le client).
- **Renouvellement** : pas de minuterie. Sur une réponse 401, le client appelle
  `recoverSession()` → server action `refreshSession`, qui repose les cookies, puis
  réessaie. Recharger une page de l'app a le même effet. Durées relevées le 2026-12-24 avec `account_status` (noms et expirations, jamais les valeurs) :
  `__Host-cr-access-token` (+ `__Host-cr-access-token-refresh-at`, `__Host-cr-whop-id`) **24 h**,
  renouvelé automatiquement ; `__Host-cr-session` **30 jours** ; `__Host-cr-device` ~13 mois ;
  `__Host-cr-google-sign-in` quelques minutes (le temps de l'OAuth). En pratique : un
  `npm run login` tient tant que la session de 30 jours n'a pas expiré.
- Unités : dans `configuration`, `budget`, `payoutModel[].rate/minPayout/maxPayout` sont
  en **centimes** ; les champs `*Cents` aussi. Le MCP renvoie des dollars.
- Choix du MCP : **profil Chromium dédié** (dans le dossier de données de l'utilisateur, voir le README).
  `npm run login` l'ouvre sans automatisation pour la connexion Google ; le serveur le
  relance en headless (playwright-core) et exécute `fetch('/api/…')` dans une page du site.
  Sur 401 : recharge `/c/campaigns`, réessaie une fois, sinon demande un nouveau login.
  Le navigateur headless se ferme après 2 min d'inactivité pour libérer le profil.
  `--password-store=basic` des deux côtés, sinon les cookies chiffrés sont illisibles.

### Services et routes utilisés

Client API = Hono RPC (`b.campaigns[":id"].join.$post(...)`), 11 services :
analytics, application, auth, campaign, ledger, organization, partner, payments,
platform, submission, user. Réponses `{success, data, pagination?}` ou
`{success:false, error:{code, message, fields}}`.

| Usage | Route |
| --- | --- |
| Moi | `GET /api/user/users/me` |
| Campagnes rejointes | `GET /api/campaign/campaigns?joined=true&invited=true&status=active&limit=100` (curseur `pagination.nextCursor`) |
| Détail complet (config, brief, règles, matériel) | `GET /api/campaign/campaigns/:id` |
| Carte Discover (taux, topClips, topEarners, contentRequirements) | `GET /api/campaign/campaigns/discover/:id?ownRows=true` |
| Discover connecté | `GET /api/campaign/campaigns/discover?limit=` |
| Mes conditions de paiement | `GET /api/submission/campaigns/:id/my-payout-terms` |
| Avertissement marque | `GET /api/campaign/campaigns/:id/disclaimers/live` |
| Mes candidatures | `GET /api/campaign/campaigns/applications/me` |
| Mes soumissions | `GET /api/submission/submissions?limit=&cursor=&campaignId=` |
| Compteurs | `GET /api/submission/submissions/counts` |
| Gains | `GET /api/submission/payouts/creator-history?window=recent\|full` |
| Comptes sociaux | `GET /api/user/social-media-accounts?userId=` |
| **Rejoindre** | `POST /api/campaign/campaigns/:id/join` (option `?source=`) |
| **Quitter** | `DELETE /api/campaign/campaigns/:id/join` |
| **Candidater** | `POST /api/campaign/campaigns/:id/apply` `{socialAccountIds, …}` |
| **Soumettre un clip** | `POST /api/submission/submissions` `{campaignId, url, submissionDraftId?}` |
| **Supprimer sa soumission** | `DELETE /api/submission/submissions/:id/own` |

Refusées au compte créateur (403) : `/campaigns/:id/daily-history`, `/campaigns/:id/resources`.
« Campagnes quittées » n'existe pas dans le site : le MCP les déduit des soumissions
dont la campagne n'est plus dans la liste des campagnes rejointes.

Table complète des ~730 routes : régénérable depuis le chunk du client API
(`/c/_next/static/chunks/*` qui contient `createSubmission:`), script dans l'historique de session.

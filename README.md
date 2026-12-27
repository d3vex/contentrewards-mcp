# contentrewards-mcp

Serveur MCP local (stdio) pour [contentrewards.com](https://contentrewards.com) : campagnes de
clipping/UGC payées aux vues. Lecture publique sans compte, et outils connectés à ton compte
(campagnes rejointes, détail complet, soumissions, inscription, soumission de clip).

## Outils

| Outil | Ce qu'il fait |
| --- | --- |
| `list_campaigns` | campagnes d'un hub Discover (`clipping`, `ugc`, `tiktok`, `youtube`, `instagram`, `x`, `high-paying`, `music`, `all`) |
| `get_campaign` | détail d'une campagne : taux par plateforme, min/max par clip, budget restant, statut |
| `find_campaigns` | filtre par plateforme, taux minimal /1K vues, budget restant, catégorie, mot-clé ; tri par taux, budget ou date |
| `search_site` | recherche officielle du site (FAQ, prix, guides) |
| `get_page` | n'importe quelle page publique en Markdown (`/faqs`, `/pricing/creators`, `/articles/clipping-pay-rate-index`…) |
| `list_articles` | articles publiés, filtrables |

### Outils connectés (après `npm run login`)

| Outil | Ce qu'il fait |
| --- | --- |
| `account_status` | utilisateur connecté, compteurs, cookies de session (noms et expirations seulement) |
| `my_campaigns` | `active`, `inactive` (rejointes mais en pause/finies), `left` (quittées, déduites des soumissions), `applications` |
| `campaign_details` | brief, consignes, exigences de légende, règles, matériel de référence, taux, budget, mes conditions de paiement, exemples (meilleurs clips avec liens) |
| `browse_campaigns_live` | Discover vu depuis le compte |
| `my_submissions`, `my_social_accounts`, `my_earnings` | soumissions, comptes liés, paiements |
| `join_campaign`, `apply_to_campaign`, `submit_clip`, `leave_campaign`, `delete_my_submission` | **modifient le compte** : ne font rien sans `confirm=true` |

## Installation

Node 23.6+ (exécute le TypeScript directement, sans build).

```bash
npm install
npm test          # tests de parsing
npm run smoke     # appelle chaque outil sur le vrai site
```

Claude Code : le fichier `.mcp.json` du projet déclare le serveur. Pour l'avoir partout :

```bash
claude mcp add contentrewards -s user -- node /code/agent_ia/mcp/contentrewards/src/index.ts
```

Inspecteur MCP : `npm run inspect`.

## Connexion

```bash
npm run login
```

Ouvre un Chromium avec un profil réservé au MCP (`~/.local/share/contentrewards-mcp/profile`).
Connecte-toi avec Google, vérifie que tes campagnes s'affichent, ferme la fenêtre. Le site
renouvelle la session tout seul ; si elle finit par expirer, les outils le disent : relancer
`npm run login`. Aucun jeton n'est copié ni stocké dans le dépôt.

Test des outils connectés, en lecture seule : `npm run smoke:account`.

## Limites

- Les actions sur le compte exigent `confirm=true` : l'agent doit d'abord demander ton accord.
- Le profil Chromium du MCP ne peut pas être ouvert deux fois : fermer la fenêtre de login avant d'utiliser les outils.
- Montants avant frais (10 % côté créateur en général) ; le brief de la campagne fait foi.
- `find_campaigns` lit une page par campagne : garder `max_scan` raisonnable.

Détails techniques et piste v2 (partie connectée) : [docs/reverse-engineering.md](docs/reverse-engineering.md).

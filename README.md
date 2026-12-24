# contentrewards-mcp

Serveur MCP local (stdio), en lecture seule, pour [contentrewards.com](https://contentrewards.com) :
campagnes de clipping/UGC payées aux vues, tarifs, FAQ, articles.

## Outils

| Outil | Ce qu'il fait |
| --- | --- |
| `list_campaigns` | campagnes d'un hub Discover (`clipping`, `ugc`, `tiktok`, `youtube`, `instagram`, `x`, `high-paying`, `music`, `all`) |
| `get_campaign` | détail d'une campagne : taux par plateforme, min/max par clip, budget restant, statut |
| `find_campaigns` | filtre par plateforme, taux minimal /1K vues, budget restant, catégorie, mot-clé ; tri par taux, budget ou date |
| `search_site` | recherche officielle du site (FAQ, prix, guides) |
| `get_page` | n'importe quelle page publique en Markdown (`/faqs`, `/pricing/creators`, `/articles/clipping-pay-rate-index`…) |
| `list_articles` | articles publiés, filtrables |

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

## Limites

- Lecture seule, données publiques : pas de connexion, pas de soumission de clip.
- Montants avant frais (10 % côté créateur en général) ; le brief de la campagne fait foi.
- `find_campaigns` lit une page par campagne : garder `max_scan` raisonnable.

Détails techniques et piste v2 (partie connectée) : [docs/reverse-engineering.md](docs/reverse-engineering.md).

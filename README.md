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

Il faut :
- **Node.js 22.18 ou plus récent** (il exécute le TypeScript directement, sans build) ;
- **Google Chrome, Chromium, Brave ou Edge** installé (détecté tout seul sur Linux, macOS et Windows) ;
- un compte contentrewards.com, seulement pour les outils connectés.

```bash
git clone https://github.com/d3vex/contentrewards-mcp.git
cd contentrewards-mcp
npm install
npm run setup:claude   # déclare le serveur dans Claude Code, pour tous tes projets
```

Redémarre ensuite Claude Code (ou tape `/mcp`). `npm run setup:claude -- project` le déclare
seulement pour le projet courant. Le serveur tourne depuis le dossier cloné : ne le déplace pas
après coup, ou relance `npm run setup:claude`.

### Autres clients MCP (Claude Desktop, Cursor…)

Ajoute dans leur configuration, avec le chemin absolu de ton clone :

```json
{
  "mcpServers": {
    "contentrewards": {
      "command": "node",
      "args": ["/chemin/vers/contentrewards-mcp/src/index.ts"]
    }
  }
}
```

## Connexion (outils connectés)

```bash
npm run login
```

Ouvre ton navigateur avec un profil réservé au MCP, séparé de ton profil habituel. Connecte-toi
(Google ou autre), vérifie que tes campagnes s'affichent, puis ferme la fenêtre. Le MCP réutilise
ensuite ce profil en arrière-plan. Le site renouvelle la session tout seul (environ 30 jours) ; si
elle expire, les outils le disent et il suffit de relancer `npm run login`. Aucun jeton n'est
copié : la session reste dans le profil, sur ta machine.

Emplacement du profil :

| Système | Dossier |
| --- | --- |
| Linux | `~/.local/share/contentrewards-mcp/profile` (ou `$XDG_DATA_HOME`) |
| macOS | `~/Library/Application Support/contentrewards-mcp/profile` |
| Windows | `%LOCALAPPDATA%\contentrewards-mcp\profile` |

### Variables d'environnement

| Variable | Rôle |
| --- | --- |
| `CR_CHROME_PATH` | chemin du navigateur, si la détection ne le trouve pas |
| `CR_PROFILE_DIR` | autre dossier de profil |

## Développement

```bash
npm test               # tests de parsing
npm run typecheck
npm run smoke          # appelle chaque outil public sur le vrai site
npm run smoke:account  # outils connectés, en lecture seule
npm run inspect        # inspecteur MCP
```

## Limites

- Les actions sur le compte exigent `confirm=true` : l'agent doit d'abord demander ton accord.
- Un seul processus peut utiliser le profil à la fois : ferme la fenêtre de login avant d'utiliser les outils. Deux sessions Claude Code qui appellent les outils connectés en même temps se gênent ; le navigateur se libère après 2 min sans appel.
- Montants avant frais (10 % côté créateur en général) ; le brief de la campagne fait foi.
- `find_campaigns` lit une page par campagne : garder `max_scan` raisonnable.

Détails techniques (site public et API connectée) : [docs/reverse-engineering.md](docs/reverse-engineering.md).


Projet indépendant, sans lien avec Content Rewards. Il utilise ton propre compte, comme ton navigateur le ferait.

Licence : [MIT](LICENSE).

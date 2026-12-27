#!/usr/bin/env node
// Déclare ce serveur dans Claude Code pour tous les projets (portée « user »),
// avec le chemin absolu de ce clone. Usage : npm run setup:claude
// Une autre portée : npm run setup:claude -- project   (ou local)

import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { PROJECT_DIR } from "../src/session.ts";

const scope = process.argv[2] ?? "user";
const entry = join(PROJECT_DIR, "src", "index.ts");
const args = ["mcp", "add", "contentrewards", "-s", scope, "--", process.execPath, entry];

console.log(`claude ${args.join(" ")}`);
try {
  execFileSync("claude", args, { stdio: "inherit", shell: process.platform === "win32" });
  console.log("Fait. Redémarre Claude Code (ou /mcp) pour charger le serveur.");
} catch {
  console.error(
    "La commande `claude` a échoué ou est introuvable. Lance-la toi-même :\n" +
      `  claude mcp add contentrewards -s ${scope} -- node "${entry}"`,
  );
  process.exit(1);
}

#!/usr/bin/env node
// Ouvre le profil Chromium du MCP pour que l'utilisateur se connecte lui-même
// (Google). Aucune automatisation : c'est un Chromium normal, sans Playwright,
// pour que la connexion Google ne soit pas bloquée. Fermer la fenêtre termine.

import { spawn } from "node:child_process";
import { CHROME_PATH, PROFILE_DIR, ensureProfileDir } from "./session.ts";

ensureProfileDir();
console.log(`Profil : ${PROFILE_DIR}`);
console.log("Connecte-toi avec Google dans la fenêtre qui s'ouvre, vérifie que tu vois tes campagnes, puis ferme la fenêtre.");

const child = spawn(
  CHROME_PATH,
  [
    `--user-data-dir=${PROFILE_DIR}`,
    "--password-store=basic",
    "--no-first-run",
    "--no-default-browser-check",
    "--new-window",
    // Sinon Chromium reste en arrière-plan après la fermeture de la fenêtre.
    "--disable-background-mode",
    "--disable-extensions",
    "https://contentrewards.com/c/campaigns",
  ],
  { stdio: "ignore" },
);
child.on("exit", (code) => {
  console.log(code === 0 ? "Fenêtre fermée. Le MCP utilisera cette session." : `Chromium s'est arrêté (code ${code}).`);
  process.exit(code ?? 0);
});

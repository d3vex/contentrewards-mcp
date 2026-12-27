// Test des outils connectés EN LECTURE SEULE (aucune action sur le compte).
// Prérequis : `npm run login` fait au moins une fois.
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../src/index.ts", import.meta.url))] });
const client = new Client({ name: "smoke-account", version: "0" });
await client.connect(transport);

type Res = { content: { type: string; text?: string }[]; isError?: boolean };
async function call(name: string, args: Record<string, unknown> = {}) {
  const res = (await client.callTool({ name, arguments: args })) as Res;
  const text = res.content[0]?.text ?? "";
  console.log(`\n== ${name} ${JSON.stringify(args)} ${res.isError ? "ERREUR" : "ok"}\n${text.slice(0, res.isError ? 1500 : 600)}`);
  if (res.isError) process.exitCode = 1;
  return res.isError ? null : JSON.parse(text);
}

await call("account_status");
const mine = await call("my_campaigns", { scope: "all" });
const first = mine?.active?.[0]?.id ?? mine?.inactive?.[0]?.id;
if (first) await call("campaign_details", { campaign_id: first });
await call("my_submissions", { limit: 3 });
await call("my_social_accounts");
await call("browse_campaigns_live", { limit: 3 });
await call("my_earnings", { window: "recent" });
// Les actions d'écriture sans confirm ne doivent rien faire :
await call("join_campaign", { campaign_id: "00000000-0000-0000-0000-000000000000" });
await client.close();

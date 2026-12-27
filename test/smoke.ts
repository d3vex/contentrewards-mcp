// Test de bout en bout : lance le serveur en stdio et appelle chaque outil sur le vrai site.
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../src/index.ts", import.meta.url))] });
const client = new Client({ name: "smoke", version: "0" });
await client.connect(transport);

const { tools } = await client.listTools();
console.log("outils :", tools.map((t) => t.name).join(", "));

type Res = { content: { type: string; text?: string }[]; isError?: boolean };
async function call(name: string, args: Record<string, unknown>) {
  const res = (await client.callTool({ name, arguments: args })) as Res;
  const text = res.content[0]?.text ?? "";
  console.log(`\n== ${name} ${JSON.stringify(args)} ${res.isError ? "ERREUR" : "ok"}\n${text.slice(0, res.isError ? 2000 : 400)}`);
  if (res.isError) process.exitCode = 1;
  return text;
}

const list = JSON.parse(await call("list_campaigns", { hub: "clipping", limit: 3 }));
await call("get_campaign", { id: list.campaigns[0].id });
await call("find_campaigns", { hub: "high-paying", platform: "YouTube", min_rate_per_1k: 2, max_scan: 15, limit: 3 });
await call("search_site", { q: "creator fees", limit: 1 });
await call("get_page", { path: "/pricing/creators", max_chars: 600 });
await call("list_articles", { query: "tiktok", limit: 3 });

await client.close();

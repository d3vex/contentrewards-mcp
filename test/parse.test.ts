import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCampaign, parseLinkList, parseMoney, sections, unescapeMd } from "../src/parse.ts";
import { toSiteUrl } from "../src/http.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

test("parseMoney", () => {
  assert.equal(parseMoney("$15,000.00"), 15000);
  assert.equal(parseMoney("$2.00 per 1,000 views"), 2);
  assert.equal(parseMoney("rien"), null);
});

test("unescapeMd", () => {
  assert.equal(unescapeMd("A \\| B \\[x\\] \\&"), "A | B [x] &");
});

test("parseCampaign sur la fixture Samsung", () => {
  const c = parseCampaign(fixture("campaign.md"), "491167cf-de51-4f1a-aa8a-e2d5dd1b3dad");
  assert.equal(c.brand, "ClippedIn");
  assert.equal(c.brandUrl, "https://contentrewards.com/clippedin");
  assert.equal(c.status, "Accepting clips");
  assert.equal(c.budget, 15000);
  assert.ok(c.budgetLeft !== null && c.budgetLeft > 0);
  assert.deepEqual(c.platforms, ["TikTok", "Instagram", "YouTube"]);
  assert.equal(c.rates.length, 3);
  assert.equal(c.rates[0].platform, "Tiktok");
  assert.equal(c.rates[0].maxPayout, 500);
  assert.equal(c.maxRatePer1k, 2);
  assert.ok(c.payoutTiming?.includes("7-day"));
});

test("parseLinkList garde les ids de campagne", () => {
  const md = fixture("hub.md");
  const links = parseLinkList(md).filter((l) => l.id);
  assert.ok(links.length > 10);
  assert.ok(sections(md).byTitle.has("Campaign figures"));
});

test("toSiteUrl refuse les autres hôtes et /api", () => {
  assert.throws(() => toSiteUrl("https://evil.example/x"));
  assert.throws(() => toSiteUrl("/api/geo"));
  assert.throws(() => toSiteUrl("/c/api/identity/x"));
  assert.equal(toSiteUrl("/faqs").href, "https://contentrewards.com/faqs");
});

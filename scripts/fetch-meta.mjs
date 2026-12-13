// Pulls daily, ad-level Meta figures for the Hyway SXS and Machine Match campaigns and writes data/meta-daily.json.
//
// Usage: META_ACCESS_TOKEN=... node scripts/fetch-meta.mjs
//
// The page adds these daily rows up for whatever date range the viewer picks, so this file is
// the only thing the daily refresh needs to change. Before writing, the script checks that the
// daily ad rows add up to Meta's own campaign total for the same window; if they don't, it
// exits non-zero and leaves the existing file alone.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const CONFIG = {
  accountId: "450804444047757",
  timezone: "Pacific/Auckland",
  apiVersion: process.env.META_API_VERSION || "v25.0",
  graphBase: process.env.META_GRAPH_BASE || "https://graph.facebook.com",
  // Each campaign is reported on its own goal: purchases or landing page views.
  campaigns: {
    "120250426169060241": { label: "Small Machinery (SXS)", goal: "purchases", start: "2026-12-03" },
    "120249465359630241": { label: "Machine Match", goal: "landingPageViews", start: "2026-09-30" }
  }
};

// First match wins, so nothing is counted twice under two action types.
const ACTION_TYPES = {
  landingPageViews: ["landing_page_view", "omni_landing_page_view"],
  addToCart: ["omni_add_to_cart", "offsite_conversion.fb_pixel_add_to_cart", "add_to_cart"],
  purchases: ["omni_purchase", "offsite_conversion.fb_pixel_purchase", "purchase"]
};
const FIELDS = ["impressions", "clicks", "linkClicks", "landingPageViews", "addToCart", "purchases", "purchaseValue", "spend"];
const OUT = new URL("../data/meta-daily.json", import.meta.url);
const CHUNK_DAYS = 31;
const CAMPAIGN_IDS = Object.keys(CONFIG.campaigns);
const EARLIEST = CAMPAIGN_IDS.map((id) => CONFIG.campaigns[id].start).sort()[0];

const token = process.env.META_ACCESS_TOKEN;
if (!token) {
  console.error("META_ACCESS_TOKEN is not set. Add it under the repo's Settings → Secrets and variables → Actions.");
  process.exit(1);
}

// ---------- dates (all in the ad account's NZ timezone) ----------
function todayIn(tz) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function addDays(iso, n) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function nzOffsetIso(tz) {
  // e.g. 2026-11-10T09:02:11+13:00
  const now = new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"
  }).formatToParts(now).map((p) => [p.type, p.value]));
  const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  const offMin = Math.round((local - Math.floor(now.getTime() / 1000) * 1000) / 60000);
  const sign = offMin >= 0 ? "+" : "-";
  const hh = String(Math.floor(Math.abs(offMin) / 60)).padStart(2, "0");
  const mm = String(Math.abs(offMin) % 60).padStart(2, "0");
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${sign}${hh}:${mm}`;
}

// ---------- Graph API ----------
async function graph(url, attempt = 1) {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  const err = body.error || {};
  // 1/2/4/17/32/613 are Meta's transient and rate-limit codes.
  const transient = res.status >= 500 || [1, 2, 4, 17, 32, 613].includes(err.code);
  if (transient && attempt < 5) {
    const wait = 2000 * 2 ** (attempt - 1);
    console.warn(`Meta returned ${res.status} (${err.message || "no message"}), retrying in ${wait / 1000}s`);
    await new Promise((r) => setTimeout(r, wait));
    return graph(url, attempt + 1);
  }
  if (err.code === 190) throw new Error(`Meta rejected the access token (${err.message}). Create a new System User token and update the META_ACCESS_TOKEN secret.`);
  throw new Error(`Meta API error ${res.status}: ${err.message || JSON.stringify(body)}`);
}

function insightsUrl(params) {
  const u = new URL(`${CONFIG.graphBase}/${CONFIG.apiVersion}/act_${CONFIG.accountId}/insights`);
  for (const [k, v] of Object.entries({ ...params, access_token: token })) u.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
  return u.toString();
}

async function allPages(url) {
  const rows = [];
  while (url) {
    const page = await graph(url);
    rows.push(...(page.data || []));
    url = page.paging?.next || null;
  }
  return rows;
}

function pickAction(actions, types) {
  if (!Array.isArray(actions)) return 0;
  for (const t of types) {
    const hit = actions.find((a) => a.action_type === t);
    if (hit) return Math.round(Number(hit.value) || 0);
  }
  return 0;
}

function pickValue(values, types) {
  if (!Array.isArray(values)) return 0;
  for (const t of types) {
    const hit = values.find((a) => a.action_type === t);
    if (hit) return Math.round((Number(hit.value) || 0) * 100) / 100;
  }
  return 0;
}

function metricsOf(r) {
  return {
    impressions: Number(r.impressions) || 0,
    clicks: Number(r.clicks) || 0,
    linkClicks: Number(r.inline_link_clicks) || 0,
    landingPageViews: pickAction(r.actions, ACTION_TYPES.landingPageViews),
    addToCart: pickAction(r.actions, ACTION_TYPES.addToCart),
    purchases: pickAction(r.actions, ACTION_TYPES.purchases),
    purchaseValue: pickValue(r.action_values, ACTION_TYPES.purchases),
    spend: Math.round((Number(r.spend) || 0) * 100) / 100
  };
}

const COMMON = {
  fields: "ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,impressions,clicks,inline_link_clicks,actions,action_values,spend",
  filtering: [{ field: "campaign.id", operator: "IN", value: CAMPAIGN_IDS }],
  // Match Ads Manager: each ad set's own attribution setting.
  use_unified_attribution_setting: "true",
  limit: "500"
};

// ---------- main ----------
const until = addDays(todayIn(CONFIG.timezone), -1);
const since = EARLIEST;
if (until < since) {
  console.error(`Nothing to fetch yet: first campaign starts ${since}.`);
  process.exit(1);
}

const raw = [];
for (let start = since; start <= until; start = addDays(start, CHUNK_DAYS)) {
  const end = addDays(start, CHUNK_DAYS - 1) < until ? addDays(start, CHUNK_DAYS - 1) : until;
  console.log(`Fetching ${start} to ${end}…`);
  raw.push(...(await allPages(insightsUrl({ ...COMMON, level: "ad", time_increment: "1", time_range: { since: start, until: end } }))));
}

// Meta's own whole-window totals (per ad set, so attribution matches the daily rows), to cross-check.
const totalRows = await allPages(insightsUrl({ ...COMMON, fields: "adset_id,campaign_id,impressions,clicks,inline_link_clicks,actions,action_values,spend", level: "adset", time_range: { since, until } }));
const metaTotal = Object.fromEntries(FIELDS.map((f) => [f, 0]));
for (const r of totalRows) { const m = metricsOf(r); for (const f of FIELDS) metaTotal[f] += m[f]; }

const previous = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null;
const adsets = {};
const ads = {};
const rows = [];
const sum = Object.fromEntries(FIELDS.map((f) => [f, 0]));
const campaignNames = {};

for (const r of raw) {
  const m = metricsOf(r);
  if (FIELDS.every((f) => !m[f])) continue; // skip empty days to keep the file small
  campaignNames[r.campaign_id] = r.campaign_name;
  adsets[r.adset_id] = { name: r.adset_name, campaignId: r.campaign_id };
  ads[r.ad_id] = { name: r.ad_name, adsetId: r.adset_id };
  rows.push([r.date_start, r.ad_id, ...FIELDS.map((f) => m[f])]);
  for (const f of FIELDS) sum[f] += m[f];
}
rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1));

// ---------- cross-check ----------
const problems = [];
for (const f of FIELDS) {
  const diff = Math.abs(sum[f] - metaTotal[f]);
  // Spend can drift by a few cents from rounding each day.
  const allowed = f === "spend" || f === "purchaseValue" ? Math.max(0.5, metaTotal.spend * 0.001) : 0;
  if (diff > allowed) problems.push(`${f}: daily ad rows add up to ${sum[f]} but Meta's campaign total is ${metaTotal[f]}`);
}
if (rows.length === 0) problems.push("Meta returned no rows for this campaign.");
if (previous && sum.spend + 1 < (previous.totals?.spend || 0)) problems.push(`Campaign spend went down (was ${previous.totals.spend}, now ${sum.spend.toFixed(2)}); refusing to overwrite.`);

if (problems.length) {
  console.error("Not publishing. The figures failed these checks:\n- " + problems.join("\n- "));
  process.exit(1);
}

const out = {
  updatedAt: nzOffsetIso(CONFIG.timezone),
  source: `Meta Ads (act_${CONFIG.accountId})`,
  currency: "NZD",
  timezone: CONFIG.timezone,
  campaigns: Object.fromEntries(CAMPAIGN_IDS.map((id) => [id, { ...CONFIG.campaigns[id], name: campaignNames[id] || previous?.campaigns?.[id]?.name || id }])),
  since,
  through: until,
  fields: FIELDS,
  totals: Object.fromEntries(FIELDS.map((f) => [f, f === "spend" || f === "purchaseValue" ? Math.round(sum[f] * 100) / 100 : sum[f]])),
  adsets,
  ads,
  rows
};

writeFileSync(OUT, JSON.stringify(out) + "\n");
console.log(`Wrote ${rows.length} daily rows, ${since} to ${until}: ${sum.purchases} purchases, ${sum.landingPageViews} landing page views, NZ$${sum.spend.toFixed(2)} spend, ${Object.keys(ads).length} ads.`);

// ---------- audience extras: reach, age and gender, regions ----------
// Reach and breakdowns can't be added up from daily rows, so they are fetched for each preset
// date range the page offers and written to data/meta-extra.json. If this part fails, the
// main figures above are already saved and the previous extras file is kept.
const EXTRA_OUT = new URL("../data/meta-extra.json", import.meta.url);

function presetRanges(start, end) {
  const out = {};
  for (const n of [3, 7, 14, 30]) out["last" + n] = { from: start > addDays(end, 1 - n) ? start : addDays(end, 1 - n), to: end };
  const firstThis = end.slice(0, 8) + "01";
  out.thisMonth = { from: start > firstThis ? start : firstThis, to: end };
  const lastPrev = addDays(firstThis, -1);
  if (lastPrev >= start) { const f = lastPrev.slice(0, 8) + "01"; out.lastMonth = { from: start > f ? start : f, to: lastPrev }; }
  out.toDate = { from: start, to: end };
  return out;
}

function slim(r) {
  const m = metricsOf(r);
  return { impressions: m.impressions, linkClicks: m.linkClicks, landingPageViews: m.landingPageViews, purchases: m.purchases, spend: m.spend };
}

async function extrasFor(campaignId, range) {
  const base = {
    ...COMMON,
    fields: "campaign_id,reach,impressions,inline_link_clicks,actions,action_values,spend",
    filtering: [{ field: "campaign.id", operator: "EQUAL", value: campaignId }],
    level: "campaign",
    time_range: { since: range.from, until: range.to }
  };
  const [total, ageGender, regions] = await Promise.all([
    allPages(insightsUrl(base)),
    allPages(insightsUrl({ ...base, breakdowns: "age,gender" })),
    allPages(insightsUrl({ ...base, breakdowns: "region" }))
  ]);
  return {
    from: range.from,
    to: range.to,
    reach: Number(total[0]?.reach) || 0,
    impressions: Number(total[0]?.impressions) || 0,
    ageGender: ageGender.map((r) => ({ age: r.age, gender: r.gender, ...slim(r) })),
    regions: regions.map((r) => ({ region: r.region, ...slim(r) }))
  };
}

try {
  const extra = { updatedAt: out.updatedAt, through: until, campaigns: {} };
  for (const id of CAMPAIGN_IDS) {
    extra.campaigns[id] = {};
    for (const [key, range] of Object.entries(presetRanges(CONFIG.campaigns[id].start, until))) {
      extra.campaigns[id][key] = await extrasFor(id, range);
    }
  }
  writeFileSync(EXTRA_OUT, JSON.stringify(extra) + "\n");
  console.log("Wrote audience extras (reach, age and gender, regions).");
} catch (e) {
  console.warn(`::warning::Audience extras not updated: ${e.message}`);
}

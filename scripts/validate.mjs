// Checks data/meta-daily.json (and that commentary.json parses) before publishing.
// Usage: node scripts/validate.mjs   (exits 1 and lists problems if anything is off)
import { readFileSync } from "node:fs";

const FIELDS = ["impressions", "clicks", "linkClicks", "landingPageViews", "addToCart", "purchases", "purchaseValue", "spend"];
const GOALS = ["purchases", "landingPageViews"];
const errors = [];
const fail = (msg) => errors.push(msg);
const read = (p) => JSON.parse(readFileSync(new URL("../data/" + p, import.meta.url), "utf8"));

let d;
try {
  d = read("meta-daily.json");
  read("commentary.json");
  try { read("meta-extra.json"); } catch (e) { if (e.code !== "ENOENT") throw e; }
} catch (e) {
  console.error("Could not parse JSON:", e.message);
  process.exit(1);
}

const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

if (Number.isNaN(Date.parse(d.updatedAt))) fail("updatedAt must be an ISO timestamp");
if (!isDate(d.since) || !isDate(d.through) || d.since > d.through) fail("since/through must be valid dates in order");
if (JSON.stringify(d.fields) !== JSON.stringify(FIELDS)) fail(`fields must be ${JSON.stringify(FIELDS)}`);
const campaigns = d.campaigns || {};
if (!Object.keys(campaigns).length) fail("campaigns is empty");
for (const [id, c] of Object.entries(campaigns)) {
  if (!isDate(c.start)) fail(`campaign ${id}: start must be a date`);
  if (!GOALS.includes(c.goal)) fail(`campaign ${id}: goal must be one of ${GOALS.join(", ")}`);
  if (!c.label) fail(`campaign ${id}: label is required`);
}
if (!Array.isArray(d.rows) || d.rows.length === 0) fail("rows is empty");

const sum = Object.fromEntries(FIELDS.map((f) => [f, 0]));
const seen = new Set();
(d.rows || []).forEach((r, i) => {
  const [date, adId, ...vals] = r;
  if (!isDate(date) || date < d.since || date > d.through) fail(`rows[${i}]: date ${date} is outside ${d.since} to ${d.through}`);
  const ad = d.ads?.[adId];
  const set = ad && d.adsets?.[ad.adsetId];
  if (!ad) fail(`rows[${i}]: unknown ad ${adId}`);
  else if (!set) fail(`ad ${adId} points at unknown ad set ${ad.adsetId}`);
  else if (!campaigns[set.campaignId]) fail(`ad set ${ad.adsetId} points at unknown campaign ${set.campaignId}`);
  const key = date + "|" + adId;
  if (seen.has(key)) fail(`rows[${i}]: duplicate row for ${key}`);
  seen.add(key);
  if (vals.length !== FIELDS.length) return fail(`rows[${i}]: expected ${FIELDS.length} values, got ${vals.length}`);
  vals.forEach((v, j) => {
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) fail(`rows[${i}]: ${FIELDS[j]} must be a non-negative number`);
    else sum[FIELDS[j]] += v;
  });
});

for (const f of FIELDS) {
  const want = d.totals?.[f];
  const tol = f === "spend" || f === "purchaseValue" ? 0.05 : 0;
  if (typeof want !== "number" || Math.abs(sum[f] - want) > tol) fail(`totals.${f} is ${want} but rows add up to ${sum[f]}`);
}

if (errors.length) {
  console.error("Validation failed:\n- " + errors.join("\n- "));
  process.exit(1);
}
console.log(`OK: ${d.rows.length} rows, ${Object.keys(campaigns).length} campaigns, ${d.since} to ${d.through}.`);

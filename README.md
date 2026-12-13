# Hyway Ramps Meta Ads report

A one-page performance report for Hyway Ramps' two Meta campaigns, built on the same setup as the Lodg report. Published with GitHub Pages.

## Campaigns

| Tab | Campaign | Main metric |
|---|---|---|
| Small Machinery (SXS) | Small Machinery - Sales Campaign - Dec 1st 2026 | Purchases and cost per purchase (plus add to cart, purchase value, ROAS) |
| Machine Match | Machine Match \| Traffic \| LPV \| Sept 2026 | Landing page views and cost per landing page view |

The campaign and date range are kept in the URL, for example `#c=sxs&range=last7` or `#c=machine-match&from=2026-12-01&to=2026-12-13`.

## Files

- `index.html`, `styles.css`, `app.js`: the page. No build step.
- `data/meta-daily.json`: one row per ad per day for both campaigns. Written by the daily refresh; do not hand-edit.
- `data/commentary.json`: findings, next steps and budget notes per campaign. Edited by hand only.
- `scripts/fetch-meta.mjs`: pulls the daily rows from the Meta Marketing API and checks they match Meta's own totals before writing. Campaign IDs, labels, goals and start dates are in its `CONFIG`.
- `scripts/validate.mjs`: checks the data before publishing.
- `.github/workflows/refresh.yml`: hourly refresh overnight NZ time, then publishes.

## One-time setup

1. Create a new repo (for example `lean-in-digital/hyway-report`) and push this folder to `main`.
2. In Meta Business Settings, give a system user access to the Hyway ad account (act_450804444047757) with "View performance", and generate a token with `ads_read` and no expiry. The Lodg system user can be reused if it has access to the Hyway account.
3. Add it as the repo secret `META_ACCESS_TOKEN`.
4. In Settings, Pages, set Source to GitHub Actions.
5. Run the workflow once by hand.

## Definitions

- Purchases: Meta `omni_purchase`, the same as Ads Manager's Results for the sales campaign. Purchase value from the matching action value.
- Add to cart: `omni_add_to_cart`. Landing page views: `landing_page_view`. Link clicks: `inline_link_clicks`.
- Figures use each ad set's own attribution setting, matching Ads Manager. These are Meta attributed events, not confirmed store orders.

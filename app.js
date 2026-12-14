(function () {
  "use strict";

  var TZ = "Pacific/Auckland";
  var STALE_AFTER_HOURS = 30;

  // ---------- formatting ----------
  var nf0 = new Intl.NumberFormat("en-NZ", { maximumFractionDigits: 0 });
  var nf2 = new Intl.NumberFormat("en-NZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function money(v) { return v == null ? "–" : "NZ$" + nf2.format(v); }
  function moneyShort(v) { return v == null ? "–" : "NZ$" + nf0.format(v); }
  function int(v) { return nf0.format(v || 0); }
  function pct(v) { return v == null ? "–" : nf2.format(v) + "%"; }
  function ratio(a, b) { return b > 0 ? a / b : null; }
  function dateLong(iso) {
    var p = iso.split("-").map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)).toLocaleDateString("en-NZ", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  }
  function dateShort(iso) {
    var p = iso.split("-").map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)).toLocaleDateString("en-NZ", { day: "numeric", month: "short", timeZone: "UTC" });
  }
  function daysInclusive(a, b) { return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000) + 1; }
  function timestamp(iso) {
    return new Date(iso).toLocaleString("en-NZ", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ, timeZoneName: "short" });
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  function $(id) { return document.getElementById(id); }
  function addDays(iso, n) { var d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function maxDate(a, b) { return a > b ? a : b; }
  function minDate(a, b) { return a < b ? a : b; }

  // ---------- campaign goals ----------
  // Each campaign is judged on its own goal: purchases for the sales campaign,
  // landing page views for the Machine Match traffic campaign.
  var GOALS = {
    purchases: {
      key: "purchases", label: "Purchases", single: "purchase", costLabel: "Cost per purchase",
      funnel: ["impressions", "linkClicks", "landingPageViews", "addToCart", "purchases"]
    },
    landingPageViews: {
      key: "landingPageViews", label: "Landing page views", single: "landing page view", costLabel: "Cost per landing page view",
      funnel: ["impressions", "linkClicks", "landingPageViews"]
    }
  };
  var STAGE_LABELS = { impressions: "Impressions", linkClicks: "Link clicks", landingPageViews: "Landing page views", addToCart: "Add to cart", purchases: "Purchases" };

  var meta, commentary, extra, range, campaignId, camp, goal;
  var FIELDS;

  function zero() { var t = {}; FIELDS.forEach(function (f) { t[f] = 0; }); return t; }
  function addInto(t, vals) { for (var i = 0; i < FIELDS.length; i++) t[FIELDS[i]] += vals[i]; }
  function roundMoney(t) { t.spend = Math.round(t.spend * 100) / 100; t.purchaseValue = Math.round(t.purchaseValue * 100) / 100; return t; }

  function derive(t) {
    return {
      cost: ratio(t.spend, t[goal.key]),
      ctr: t.impressions ? (t.clicks / t.impressions) * 100 : null,
      linkCtr: t.impressions ? (t.linkClicks / t.impressions) * 100 : null,
      cpc: ratio(t.spend, t.linkClicks),
      cpm: t.impressions ? (t.spend / t.impressions) * 1000 : null,
      roas: t.spend > 0 ? t.purchaseValue / t.spend : null
    };
  }

  function aggregate(from, to) {
    var totals = zero(), bySet = {}, byAd = {};
    Object.keys(meta.adsets).forEach(function (id) { if (meta.adsets[id].campaignId === campaignId) bySet[id] = zero(); });
    meta.rows.forEach(function (r) {
      if (r[0] < from || r[0] > to) return;
      var ad = meta.ads[r[1]];
      if (!ad || !bySet[ad.adsetId]) return;
      var vals = r.slice(2);
      addInto(totals, vals);
      addInto(bySet[ad.adsetId], vals);
      addInto(byAd[r[1]] || (byAd[r[1]] = zero()), vals);
    });
    roundMoney(totals);
    return {
      from: from, to: to, totals: totals,
      adsets: Object.keys(bySet).map(function (id) { var s = roundMoney(bySet[id]); s.id = id; s.label = meta.adsets[id].name; return s; }),
      ads: Object.keys(byAd).map(function (id) { var a = roundMoney(byAd[id]); a.id = id; a.name = meta.ads[id].name; a.adsetId = meta.ads[id].adsetId; return a; })
    };
  }

  // ---------- date range ----------
  var PRESETS = [
    { id: "last3", label: "Last 3 days" }, { id: "last7", label: "Last 7 days" }, { id: "last14", label: "Last 14 days" },
    { id: "last30", label: "Last 30 days" }, { id: "thisMonth", label: "This month" }, { id: "lastMonth", label: "Last month" },
    { id: "toDate", label: "Campaign to date" }
  ];
  function presetRange(id) {
    var end = meta.through, start = camp.start;
    var lastN = /^last(\d+)$/.exec(id);
    if (lastN) return { from: maxDate(start, addDays(end, 1 - Number(lastN[1]))), to: end };
    if (id === "thisMonth") return { from: maxDate(start, end.slice(0, 8) + "01"), to: end };
    if (id === "lastMonth") {
      var lastPrev = addDays(end.slice(0, 8) + "01", -1);
      if (lastPrev < start) return null;
      return { from: maxDate(start, lastPrev.slice(0, 8) + "01"), to: lastPrev };
    }
    return { from: start, to: end };
  }
  function rangeLabel(r) { var p = PRESETS.filter(function (x) { return x.id === r.preset; })[0]; return p ? p.label : "Custom range"; }
  function rangeDates(r) { return r.from === r.to ? dateLong(r.from) : dateShort(r.from) + " to " + dateLong(r.to); }

  function readHash() {
    var h = {};
    location.hash.replace(/^#/, "").split("&").forEach(function (kv) { var p = kv.split("="); if (p[0]) h[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ""); });
    return h;
  }
  function rangeFromHash(h) {
    var iso = /^\d{4}-\d{2}-\d{2}$/;
    if (iso.test(h.from || "") && iso.test(h.to || "")) {
      var from = maxDate(camp.start, minDate(h.from, h.to)), to = minDate(meta.through, maxDate(h.from, h.to));
      if (from <= to) return { preset: "custom", from: from, to: to };
    }
    var id = h.range || "last7", pr = presetRange(id) || presetRange("last7");
    return { preset: presetRange(id) ? id : "last7", from: pr.from, to: pr.to };
  }
  function writeHash() {
    var h = "c=" + campaignKey(campaignId) + "&" + (range.preset === "custom" ? "from=" + range.from + "&to=" + range.to : "range=" + range.preset);
    if (location.hash.replace(/^#/, "") !== h) history.replaceState(null, "", "#" + h);
  }
  function campaignKey(id) { return meta.campaigns[id].goal === "purchases" ? "sxs" : "machine-match"; }
  function campaignFromKey(k) {
    var ids = Object.keys(meta.campaigns);
    return ids.filter(function (id) { return campaignKey(id) === k; })[0] || ids[0];
  }

  function setRange(r) { range = r; writeHash(); renderRangeControls(); renderAll(); }

  function setCampaign(id, keepPreset) {
    campaignId = id; camp = meta.campaigns[id]; goal = GOALS[camp.goal];
    document.querySelectorAll("#campaign-tabs .platform-tab").forEach(function (t) {
      var on = t.dataset.campaign === id;
      t.classList.toggle("is-active", on); t.setAttribute("aria-selected", on ? "true" : "false");
    });
    buildPresetButtons();
    var r;
    if (keepPreset && range && range.preset !== "custom" && presetRange(range.preset)) { var pr = presetRange(range.preset); r = { preset: range.preset, from: pr.from, to: pr.to }; }
    else if (keepPreset && range && range.preset === "custom") r = rangeFromHash({ from: range.from, to: range.to });
    else r = rangeFromHash(readHash());
    renderHero();
    renderCommentary();
    setRange(r);
  }

  function buildPresetButtons() {
    $("range-presets").innerHTML = PRESETS.filter(function (p) { return presetRange(p.id); }).map(function (p) {
      return '<button type="button" class="period-btn" data-preset="' + p.id + '">' + esc(p.label) + "</button>";
    }).join("") + '<button type="button" class="period-btn" data-preset="custom">Custom dates</button>';
    [$("range-from"), $("range-to")].forEach(function (el) { el.min = camp.start; el.max = meta.through; });
    $("range-note").textContent = "Data available " + dateLong(camp.start) + " to " + dateLong(meta.through) + ".";
  }

  function setupControls() {
    $("campaign-tabs").innerHTML = Object.keys(meta.campaigns).map(function (id) {
      return '<button type="button" class="platform-tab" role="tab" data-campaign="' + id + '">' + esc(meta.campaigns[id].label) + "</button>";
    }).join("");
    $("campaign-tabs").addEventListener("click", function (e) {
      var b = e.target.closest("[data-campaign]");
      if (b && b.dataset.campaign !== campaignId) setCampaign(b.dataset.campaign, true);
    });
    $("range-presets").addEventListener("click", function (e) {
      var b = e.target.closest("[data-preset]");
      if (!b) return;
      if (b.dataset.preset === "custom") { $("range-custom").hidden = false; $("range-from").focus(); return; }
      var pr = presetRange(b.dataset.preset);
      $("range-custom").hidden = true;
      setRange({ preset: b.dataset.preset, from: pr.from, to: pr.to });
    });
    $("range-custom").addEventListener("submit", function (e) {
      e.preventDefault();
      var a = $("range-from").value, b = $("range-to").value;
      if (!a || !b) { $("range-error").textContent = "Pick both a start and an end date."; return; }
      var from = maxDate(camp.start, minDate(a, b)), to = minDate(meta.through, maxDate(a, b));
      if (from > to) { $("range-error").textContent = "Pick dates between " + dateLong(camp.start) + " and " + dateLong(meta.through) + "."; return; }
      $("range-error").textContent = "";
      setRange({ preset: "custom", from: from, to: to });
    });
  }

  function renderRangeControls() {
    document.querySelectorAll("#range-presets .period-btn").forEach(function (b) {
      var on = b.dataset.preset === range.preset;
      b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    $("range-from").value = range.from; $("range-to").value = range.to;
    $("range-custom").hidden = range.preset !== "custom";
  }

  // ---------- sections ----------
  function renderHero() {
    $("hero-sub").textContent = camp.label + " · optimising for " + goal.label.toLowerCase() + " · started " + dateLong(camp.start);
    $("updated").textContent = "Data last updated: " + timestamp(meta.updatedAt);
    var age = (Date.now() - Date.parse(meta.updatedAt)) / 3600000;
    if (age > STALE_AFTER_HOURS) {
      $("stale").hidden = false;
      $("stale").textContent = "Heads up: these figures have not refreshed since " + timestamp(meta.updatedAt) + ".";
    }
  }

  function card(v, l, primary) {
    return '<div class="kpi' + (primary ? " kpi--primary" : "") + '"><div class="kpi__label">' + esc(l) + '</div><div class="kpi__value">' + esc(v) + "</div></div>";
  }
  function stat(v, l) { return '<div class="stat"><div class="stat__value">' + esc(v) + '</div><div class="stat__label">' + esc(l) + "</div></div>"; }

  // Reach and audience breakdowns come from data/meta-extra.json, which holds one set per preset
  // range (they can't be added up from daily rows). Custom ranges have none.
  function extraFor(p) {
    if (!extra || !extra.campaigns || range.preset === "custom") return null;
    var e = (extra.campaigns[campaignId] || {})[range.preset];
    return e && e.from === p.from && e.to === p.to ? e : null;
  }

  function benchmarkLine(t) {
    var b = ((commentary.campaigns || {})[campaignId] || {}).benchmark;
    var el = $("benchmark");
    if (!b || !t.landingPageViews) { el.hidden = true; return; }
    var now = t.spend / t.landingPageViews, diff = ((now - b.costPerLpv) / b.costPerLpv) * 100;
    var word = Math.abs(diff) < 3 ? "in line with" : diff < 0 ? nf0.format(Math.abs(diff)) + "% lower than" : nf0.format(diff) + "% higher than";
    el.hidden = false;
    el.innerHTML = "<strong>Cost per landing page view " + money(now) + "</strong>, " + esc(word) + " " + esc(b.label) + " (" + money(b.costPerLpv) + ").";
  }

  function renderResults(p) {
    var t = p.totals, x = derive(t);
    $("results-eyebrow").textContent = camp.label;
    $("results-title").textContent = rangeLabel(range);
    $("results-sub").textContent = rangeDates(p) + " (" + daysInclusive(p.from, p.to) + (p.from === p.to ? " day" : " days") + "), " + camp.name;
    var kpis, stats;
    if (goal.key === "purchases") {
      kpis = [card(int(t.purchases), "Purchases", true), card(money(x.cost), "Cost per purchase", true), card(moneyShort(t.spend), "Spend"),
        card(money(t.purchaseValue), "Purchase value"), card(x.roas == null ? "–" : nf2.format(x.roas) + "x", "ROAS"), card(int(t.addToCart), "Add to cart")];
      stats = [stat(int(t.impressions), "Impressions"), stat(int(t.linkClicks), "Link clicks"), stat(pct(x.linkCtr), "Link CTR"),
        stat(int(t.landingPageViews), "Landing page views")];
    } else {
      kpis = [card(int(t.landingPageViews), "Landing page views", true), card(money(x.cost), "Cost per landing page view", true), card(moneyShort(t.spend), "Spend")];
      stats = [stat(int(t.impressions), "Impressions"), stat(int(t.linkClicks), "Link clicks"), stat(pct(x.linkCtr), "Link CTR"),
        stat(money(x.cpc), "Cost per link click")];
    }
    var e = extraFor(p);
    stats.unshift(stat(e ? int(e.reach) : "–", "Reach"), stat(e && e.reach ? nf2.format(e.impressions / e.reach) : "–", "Frequency"));
    $("kpis").innerHTML = kpis.join("");
    $("stats").innerHTML = stats.join("");
    benchmarkLine(t);
  }

  var STATUS_LABELS = { great: "Great, above average", good: "Good, on track", watch: "Ok, watch", poor: "Low, take action" };
  function rateStatus(rate, great, good, watch) {
    if (rate == null) return null;
    return rate >= great ? "great" : rate >= good ? "good" : rate >= watch ? "watch" : "poor";
  }
  // Benchmarks per step, in %: [great, good, watch]
  var BENCH = { linkClicks: [2, 1.2, 0.7], landingPageViews: [85, 70, 50], addToCart: [5, 3, 1], purchases: [30, 15, 5] };
  var RATE_TEXT = { linkClicks: " click through", landingPageViews: " of clicks loaded the page", addToCart: " of page views added to cart", purchases: " of add to carts purchased" };

  function renderFunnel(p) {
    var t = p.totals, steps = goal.funnel;
    $("funnel-sub").textContent = steps.map(function (s) { return STAGE_LABELS[s]; }).join(" → ") + ", " + rangeDates(p) + ".";
    var max = t.impressions || 1;
    var html = steps.map(function (s, i) {
      var v = t[s], rate = i ? ratio(v, t[steps[i - 1]]) : null, r = rate == null ? null : rate * 100;
      var status = i && BENCH[s] && v + t[steps[i - 1]] > 0 ? rateStatus(r, BENCH[s][0], BENCH[s][1], BENCH[s][2]) : null;
      var small = s === "addToCart" || s === "purchases";
      if (small && t[steps[i - 1]] < 20) status = null; // too few to judge
      var width = Math.max(6, (v / max) * 100);
      var note = s === "landingPageViews" && r != null && r > 100 ? "Above 100% because Meta counts repeat visits and page loads from other parts of the ad, such as carousel cards, as landing page views, while link clicks only count taps on the ad's link." : null;
      return '<div class="funnel__row"><div class="funnel__meta"><div class="funnel__step">' + String(i + 1).padStart(2, "0") + "</div>" +
        '<div><div class="funnel__label">' + esc(STAGE_LABELS[s]) + '</div><div class="funnel__value">' + int(v) + "</div></div></div>" +
        '<div class="funnel__bar-col"><div class="funnel__bar-wrap"><div class="funnel__bar' + (status ? " funnel__bar--" + status : "") + '" style="width:' + width.toFixed(1) + '%"></div></div>' +
        (i ? '<div class="funnel__rate' + (status ? " funnel__rate--" + status : "") + '">' + esc(pct(r) + RATE_TEXT[s]) +
          (status ? ' <span class="funnel__status funnel__status--' + status + '">' + STATUS_LABELS[status] + "</span>" : "") + "</div>" : "") +
        (note ? '<div class="funnel__note">' + esc(note) + "</div>" : "") +
        "</div></div>";
    }).join("");
    $("meta-funnel").innerHTML = '<div class="funnel-diagram">' + html + "</div>";
  }

  function deltaBadge(now, prev, higherIsBetter) {
    if (now == null || prev == null || prev === 0) return '<span class="delta">No comparison</span>';
    var change = ((now - prev) / prev) * 100, cls = "delta";
    if (higherIsBetter !== null && Math.abs(change) >= 0.5) cls += (higherIsBetter ? change > 0 : change < 0) ? " delta--good" : " delta--bad";
    return '<span class="' + cls + '">' + (change > 0 ? "▲" : change < 0 ? "▼" : "") + " " + nf0.format(Math.abs(change)) + "% vs previous period</span>";
  }

  function renderMomentum(p) {
    var len = daysInclusive(p.from, p.to), prevTo = addDays(p.from, -1), prevFrom = addDays(p.from, -len);
    $("momentum-title").textContent = "Compared with the previous " + len + (len === 1 ? " day" : " days");
    if (prevFrom < camp.start) {
      $("momentum-sub").textContent = rangeDates(p) + ". The campaign hasn't run for a full " + len + " days before this range, so there's nothing to compare against yet.";
      $("compare").innerHTML = "";
      return;
    }
    var q = aggregate(prevFrom, prevTo), a = p.totals, b = q.totals, xa = derive(a), xb = derive(b);
    $("momentum-sub").textContent = rangeDates(p) + ", compared with " + rangeDates(q) + ".";
    var cards = [
      { l: "Spend", now: a.spend, prev: b.spend, fmt: money, better: null },
      { l: goal.label, now: a[goal.key], prev: b[goal.key], fmt: int, better: true },
      { l: goal.costLabel, now: xa.cost, prev: xb.cost, fmt: money, better: false },
      goal.key === "purchases"
        ? { l: "Add to cart", now: a.addToCart, prev: b.addToCart, fmt: int, better: true }
        : { l: "Link CTR", now: xa.linkCtr, prev: xb.linkCtr, fmt: pct, better: true }
    ];
    $("compare").innerHTML = cards.map(function (c) {
      return '<div class="delta-card"><div class="delta-card__label">' + esc(c.l) + '</div><div class="delta-card__value">' + esc(c.fmt(c.now)) +
        '</div><div class="delta-card__prev">Previous period: ' + esc(c.fmt(c.prev)) + "</div>" + deltaBadge(c.now, c.prev, c.better) + "</div>";
    }).join("");
  }

  function mini(v, l) { return '<div><div class="v">' + esc(v) + '</div><div class="l">' + esc(l) + "</div></div>"; }

  function renderAdsets(p) {
    var sets = p.adsets.filter(function (s) { return s.impressions || s.spend; });
    $("adsets-sub").textContent = rangeDates(p) + ".";
    if (!sets.length) { $("adsets").innerHTML = '<p class="section__sub">No ad set delivery in this range.</p>'; $("share").innerHTML = ""; return; }
    var total = sets.reduce(function (s, a) { return s + a[goal.key]; }, 0);
    var leadId = total && sets.length > 1 ? sets.slice().sort(function (a, b) { return (ratio(a.spend, a[goal.key]) || 1e9) - (ratio(b.spend, b[goal.key]) || 1e9); })[0].id : null;
    $("adsets").innerHTML = sets.map(function (s) {
      var x = derive(s);
      var minor = goal.key === "purchases"
        ? [mini(int(s.impressions), "Impressions"), mini(int(s.linkClicks), "Link clicks"), mini(int(s.landingPageViews), "Page views"), mini(int(s.addToCart), "Add to cart")]
        : [mini(int(s.impressions), "Impressions"), mini(int(s.linkClicks), "Link clicks"), mini(pct(x.linkCtr), "Link CTR"), mini(money(x.cpc), "Cost per click")];
      return '<article class="adset' + (s.id === leadId ? " adset--lead" : "") + '"><div class="adset__eyebrow">Ad set</div><h3>' + esc(s.label) + "</h3>" +
        '<div class="adset__main">' + mini(int(s[goal.key]), goal.label) + mini(money(x.cost), goal.costLabel) + mini(money(s.spend), "Spend") + "</div>" +
        '<div class="adset__minor">' + minor.join("") + "</div></article>";
    }).join("");
    if (total > 0 && sets.length === 2) {
      var w = (sets[0][goal.key] / total) * 100;
      $("share").innerHTML = '<div class="share__labels"><span>Share of the ' + int(total) + " " + goal.label.toLowerCase() + "</span><span>" +
        sets.map(function (s) { return esc(s.label) + " " + int(s[goal.key]); }).join(" · ") + "</span></div>" +
        '<div class="share__bar" role="img" aria-label="Share by ad set"><span style="width:' + w.toFixed(2) + '%"></span><span style="width:' + (100 - w).toFixed(2) + '%"></span></div>';
    } else $("share").innerHTML = "";
  }

  // Ad previews, matched on the start of the ad name in Meta.
  var AD_SHOTS = [
    [/^Ad #1 Static/i, "assets/ad-1-static-sxs.png"],
    [/^Ad #2 - SXS Video/i, "assets/ad-2-video-sxs.png"],
    [/^Ad #3 Static/i, "assets/ad-3-static-natural.png"],
    [/^Ad #4 Carousel/i, "assets/ad-4-carousel.png"]
  ];
  function adShot(name) { for (var i = 0; i < AD_SHOTS.length; i++) if (AD_SHOTS[i][0].test(name)) return AD_SHOTS[i][1]; return null; }

  function renderAds(p) {
    var sets = meta.adsets;
    $("ads-period").textContent = rangeDates(p);
    $("all-title").textContent = "All ads, " + rangeLabel(range).toLowerCase();
    $("all-ads-sub").textContent = rangeDates(p) + ". Ads with no delivery in this range are hidden.";
    var isSales = goal.key === "purchases";
    // Sales: purchases are too few to rank on, so rank by purchases, then add to carts, then cost per page view.
    $("ads-sub").textContent = isSales
      ? "Ranked by purchases, then add to carts, then cost per landing page view, for " + rangeDates(p) + "."
      : "Ranked by cost per landing page view (ads with at least 10 page views), for " + rangeDates(p) + ".";
    var live = p.ads.filter(function (a) { return a.impressions || a.spend; });
    var top = isSales
      ? live.slice().sort(function (a, b) { return b.purchases - a.purchases || b.addToCart - a.addToCart || (ratio(a.spend, a.landingPageViews) || 1e9) - (ratio(b.spend, b.landingPageViews) || 1e9); })
      : live.filter(function (a) { return a.landingPageViews >= 10; }).sort(function (a, b) { return a.spend / a.landingPageViews - b.spend / b.landingPageViews; });
    top = top.slice(0, 3);
    $("top-ads").innerHTML = top.length ? top.map(function (a, i) {
      var x = derive(a);
      var head = isSales
        ? '<div class="ad-card__cpl">' + int(a.purchases) + " <small>" + (a.purchases === 1 ? "purchase" : "purchases") + " · " + int(a.addToCart) + " add to cart</small></div>"
        : '<div class="ad-card__cpl">' + money(x.cost) + " <small>per landing page view</small></div>";
      var grid = isSales
        ? [mini(moneyShort(a.spend), "Spent"), mini(int(a.landingPageViews), "Page views"), mini(money(ratio(a.spend, a.landingPageViews)), "Cost per page view"), mini(int(a.impressions), "Impressions"), mini(int(a.linkClicks), "Link clicks"), mini(pct(x.linkCtr), "Link CTR")]
        : [mini(int(a.landingPageViews), "Page views"), mini(moneyShort(a.spend), "Spent"), mini(int(a.impressions), "Impressions"), mini(int(a.linkClicks), "Link clicks"), mini(pct(x.linkCtr), "Link CTR"), mini(money(x.cpc), "Cost per click")];
      var shot = adShot(a.name);
      return '<article class="ad-card">' + (shot ? '<img class="ad-card__shot" src="' + esc(shot) + '" alt="' + esc(a.name) + ' ad preview">' : "") + '<div class="ad-card__rank">' + String(i + 1).padStart(2, "0") + " · " + esc(sets[a.adsetId] ? sets[a.adsetId].name : "") + "</div>" +
        "<h3>" + esc(a.name) + "</h3>" + head + '<div class="ad-card__grid">' + grid.join("") + "</div></article>";
    }).join("") : '<p class="section__sub">Not enough delivery in this date range to rank ads.</p>';

    var cols = isSales
      ? ["Ad", "Ad set", "Spend", "Impressions", "Link CTR", "Page views", "Add to cart", "Purchases", "Cost per purchase"]
      : ["Ad", "Ad set", "Spend", "Impressions", "Link CTR", "Link clicks", "Page views", "Cost per page view"];
    $("ads-table").querySelector("thead tr").innerHTML = cols.map(function (c, i) { return '<th scope="col"' + (i > 1 ? ' class="num"' : "") + ">" + c + "</th>"; }).join("");
    var rows = live.sort(function (a, b) { return b.spend - a.spend; });
    $("ads-table").querySelector("tbody").innerHTML = rows.length ? rows.map(function (a) {
      var x = derive(a), cells = [money(a.spend), int(a.impressions), pct(x.linkCtr)];
      cells = cells.concat(isSales ? [int(a.landingPageViews), int(a.addToCart), int(a.purchases), a.purchases ? money(x.cost) : "–"] : [int(a.linkClicks), int(a.landingPageViews), a.landingPageViews ? money(x.cost) : "–"]);
      return "<tr><td>" + esc(a.name) + '</td><td class="muted">' + esc(sets[a.adsetId] ? sets[a.adsetId].name : "") + "</td>" +
        cells.map(function (c) { return '<td class="num">' + esc(c) + "</td>"; }).join("") + "</tr>";
    }).join("") : '<tr><td colspan="' + cols.length + '" class="muted">No ad delivery in this range.</td></tr>';
  }

  // Hand-written notes from data/commentary.json, one block per campaign. They describe the
  // period they were written for, so they show their review date rather than following the filter.
  function renderCommentary() {
    var c = (commentary.campaigns || {})[campaignId] || {};
    var reviewed = commentary.reviewedOn;
    $("reviewed").textContent = reviewed ? "Written by Elevate Marketing on " + dateLong(reviewed) + "." : "";
    function items(list) { return (list || []).map(function (s) { return "<li><div><h4>" + esc(s.title) + "</h4><p>" + esc(s.body) + "</p></div></li>"; }).join(""); }
    $("findings").innerHTML = items(c.findings);
    $("next-steps").innerHTML = items(c.nextSteps);
    if (c.budget && c.budget.length) {
      $("budget").hidden = false;
      $("budget").innerHTML = '<p class="budget__title">Budget</p>' + c.budget.map(function (b) { return '<div class="budget__item"><div class="v">' + esc(b.value) + '</div><div class="l">' + esc(b.label) + "</div></div>"; }).join("");
    } else $("budget").hidden = true;
  }

  function bars(rows, total) {
    var max = Math.max.apply(null, rows.map(function (r) { return r.v; }).concat([1]));
    return rows.map(function (r) {
      return '<div class="aud-row"><span>' + esc(r.label) + '</span><div class="bar"><span style="width:' + (r.v / max * 100).toFixed(1) + '%"></span></div><span class="n">' +
        (total ? nf0.format(r.v / total * 100) + "%" : "–") + "</span></div>";
    }).join("");
  }

  function renderAudience(p) {
    var e = extraFor(p);
    if (!e) {
      $("aud-sub").textContent = range.preset === "custom"
        ? "Audience breakdowns are available for the preset date ranges only. Pick one above to see them."
        : "Audience breakdowns for this range will appear after the next overnight refresh.";
      $("aud-body").hidden = true;
      return;
    }
    $("aud-body").hidden = false;
    $("aud-sub").textContent = rangeDates(p) + ". Gender and age are shares of landing page views. Regions are shares of link clicks, because Meta doesn't report page views by region.";
    var byG = {}, byA = {}, lpv = 0;
    e.ageGender.forEach(function (r) {
      byG[r.gender] = (byG[r.gender] || 0) + r.landingPageViews;
      byA[r.age] = (byA[r.age] || 0) + r.landingPageViews;
      lpv += r.landingPageViews;
    });
    var gl = { male: "Male", female: "Female", unknown: "Unknown" };
    $("aud-gender").innerHTML = bars(["male", "female", "unknown"].filter(function (g) { return byG[g]; }).map(function (g) { return { label: gl[g], v: byG[g] }; }), lpv);
    $("aud-age").innerHTML = bars(Object.keys(byA).sort().map(function (a) { return { label: a, v: byA[a] }; }), lpv);
    var clicks = e.regions.reduce(function (s, r) { return s + r.linkClicks; }, 0);
    var top = e.regions.filter(function (r) { return r.region !== "Unknown"; }).sort(function (a, b) { return b.linkClicks - a.linkClicks; }).slice(0, 6);
    $("aud-regions").innerHTML = bars(top.map(function (r) { return { label: r.region.replace(/ Region$/, ""), v: r.linkClicks }; }), clicks) +
      '<p class="aud-note">Top 6 of ' + e.regions.length + " regions.</p>";
  }

  function renderAll() {
    var p = aggregate(range.from, range.to);
    renderResults(p); renderFunnel(p); renderMomentum(p); renderAudience(p); renderAdsets(p); renderAds(p);
  }

  function load(path) {
    return fetch(path + "?v=" + Date.now(), { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error(path + " returned " + r.status); return r.json(); });
  }

  Promise.all([load("data/meta-daily.json"), load("data/commentary.json"), load("data/meta-extra.json").catch(function () { return null; })]).then(function (res) {
    meta = res[0]; commentary = res[1]; extra = res[2]; FIELDS = meta.fields;
    setupControls();
    setCampaign(campaignFromKey(readHash().c), false);
    window.addEventListener("hashchange", function () {
      var h = readHash(), id = campaignFromKey(h.c);
      if (id !== campaignId) { setCampaign(id, false); return; }
      var r = rangeFromHash(h);
      if (r.from !== range.from || r.to !== range.to || r.preset !== range.preset) setRange(r);
    });
  }).catch(function (err) {
    $("hero-sub").textContent = "The latest figures could not be loaded. Please refresh in a minute.";
    console.error(err);
  });
})();

// OhAuthCat status page. Reads Upptime's data from this repository at view
// time (history/summary.json for current state and daily downtime, issues
// labelled "status" for incidents), so the page needs no rebuild when a
// check runs. It first draws the last known state (snapshot.js, written when
// the page is published, or the visitor's own cached copy if newer), so no
// row ever flashes an unknown state while the live data loads.
"use strict";

const {
  dayKey, dayState: coreDayState, uptimePercent, parseStartTime, pickSnapshot,
  parseLastCheck, checkAge, minutesText, combineChecks, combineSince, heroText,
} = window.OhcStatus;

const REPO = "ohauthcat/status";
// A local preview (localhost) reads the sample data in ../preview instead.
const PREVIEW = location.hostname === "localhost";
const SUMMARY_URL = PREVIEW ? "../preview/summary.json" : `https://raw.githubusercontent.com/${REPO}/main/history/summary.json`;
const ISSUES_URL = PREVIEW ? "../preview/issues.json" : `https://api.github.com/repos/${REPO}/issues?state=all&labels=status&per_page=100`;
const RUNS_URL = PREVIEW ? "../preview/runs.json" : `https://api.github.com/repos/${REPO}/actions/workflows/uptime.yml/runs?status=success&per_page=1`;
const HISTORY_YML = (slug) => PREVIEW ? null : `https://raw.githubusercontent.com/${REPO}/main/history/${slug}.yml`;
const CACHE_KEY = "ohauthcat.status.last";
const DAYS = 90;
const HISTORY_DAYS = 14;
// Days before production monitoring began show as "No data".
const MONITORING_START = PREVIEW ? "2026-08-01" : "2026-11-03";

// `checks` are the Upptime checks a row rests on; the first is its own.
const GROUPS = [
  { name: "Sign-in", items: [
    { checks: ["sign-in"], name: "Sign-in (SAML and OIDC)", host: "auth.ohauthcat.com" },
    { checks: ["hosted-sign-in", "hosted-sign-in-api"], name: "Hosted sign-in pages", host: "signin.ohauthcat.com" },
  ] },
  { name: "Directory sync", items: [
    { checks: ["scim"], name: "SCIM", host: "scim.ohauthcat.com" },
  ] },
  { name: "Developers", items: [
    { checks: ["management-api"], name: "Management API", host: "api.ohauthcat.com" },
    { checks: ["dashboard"], name: "Dashboard", host: "console.ohauthcat.com" },
  ] },
  { name: "Customer setup", items: [
    { checks: ["setup-portal"], name: "Setup portal", host: "connect.ohauthcat.com" },
  ] },
];

const STATE_TEXT = {
  ok: "Operational",
  partial: "Degraded",
  major: "Outage",
  none: "Not live yet",
};

const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue;
    if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
}

function lastDays(count) {
  const out = [];
  const today = new Date();
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i));
    out.push(dayKey(d));
  }
  return out;
}

function formatDay(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });
}

function formatTime(iso) {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short",
  });
}

// First check day per site slug (from history/<slug>.yml startTime).
let SINCE = {};

function siteOf(sites, component) {
  return combineChecks(sites, component.checks);
}

function dayState(key, component, site) {
  return coreDayState(key, site, combineSince(SINCE, component.checks), MONITORING_START, dayKey(new Date()));
}

function currentState(site) {
  if (!site) return "none";
  if (site.status === "down") return "major";
  if (site.status === "degraded") return "partial";
  return "ok";
}

// Upptime titles incidents "🛑 Sign-in is down"; drop the emoji.
function cleanTitle(title) {
  return title.replace(/^[^\p{L}\p{N}]+/u, "").trim();
}

function incidentState(issue) {
  if (issue.state === "closed") return "resolved";
  return /degraded/i.test(issue.title) ? "partial" : "major";
}

// Only a GitHub issue URL becomes a link; anything else stays plain text.
function safeIssueUrl(url) {
  return typeof url === "string" && url.startsWith("https://github.com/") ? url : null;
}

function incidentLink(issue) {
  const text = cleanTitle(String(issue.title || ""));
  const href = safeIssueUrl(issue.html_url);
  return href ? el("a", { href, text }) : el("span", { text });
}

function incidentNode(issue) {
  const state = incidentState(issue);
  const meta = issue.state === "closed"
    ? `Resolved ${formatTime(issue.closed_at)}. Lasted ${minutesText(Math.max(1, Math.round((new Date(issue.closed_at) - new Date(issue.created_at)) / 60000)))}.`
    : `Investigating since ${formatTime(issue.created_at)}.`;
  return el("li", { class: "incident", dataset: { state } }, [
    el("div", { class: "incident-title" }, incidentLink(issue)),
    el("p", { class: "incident-meta mono", text: meta }),
  ]);
}

// The hero: headline, the time of the last check and the live panel.
function renderHero(sites, openIssues, checkedAt) {
  const now = new Date();
  const components = GROUPS.flatMap((g) => g.items);
  const states = components.map((c) => currentState(siteOf(sites, c)));
  const age = checkAge(checkedAt, now);
  const hero = heroText({ states, incidents: openIssues.map(incidentState), monitored: sites.length > 0, age });
  $("headline").textContent = hero.headline;
  $("lede").textContent = hero.lede;
  const warning = $("stale");
  warning.textContent = hero.warning || "";
  warning.hidden = !hero.warning;
  const updated = $("updated");
  if (hero.state === "none" || age === null) {
    updated.textContent = "";
    updated.removeAttribute("title");
  } else {
    const at = new Date(checkedAt);
    updated.textContent = `Last check ${at.toDateString() === now.toDateString()
      ? at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", timeZoneName: "short" })
      : formatTime(checkedAt)}`;
    updated.title = checkedAt.replace(/\.\d{3}Z$/, "Z");
  }
  const pillNode = $("panel-pill");
  pillNode.dataset.state = hero.state;
  pillNode.textContent = hero.pill;
  $("panel-foot").dataset.state = hero.state;
  $("foot-left").textContent = hero.foot;
  $("foot-right").textContent = hero.state === "none" || age === null ? "" : age === 0 ? "just now" : `${minutesText(age)} ago`;
  $("now-rows").replaceChildren(...components.map((c, i) => {
    const s = states[i];
    return el("li", { class: "row", dataset: { state: s } }, [
      el("span", { class: "mark", "aria-hidden": "true" }),
      el("span", { class: "name" }, [document.createTextNode(c.name), el("small", { text: c.host })]),
      el("span", { class: "state", text: STATE_TEXT[s] }),
    ]);
  }));
}

function renderActive(openIssues) {
  const section = $("active");
  const list = $("active-list");
  list.replaceChildren(...openIssues.map(incidentNode));
  section.hidden = openIssues.length === 0;
}

function renderComponents(sites, issues, loading = false) {
  const today = dayKey(new Date());
  const days = lastDays(DAYS);
  const groups = GROUPS.map((group) => el("div", { class: "group" }, [
    el("h3", { class: "group-name mono", text: group.name }),
    ...group.items.map((component) => {
      const site = siteOf(sites, component);
      const state = currentState(site);
      const since = combineSince(SINCE, component.checks);
      const pct = uptimePercent(days, site, since, MONITORING_START, today);
      const pct30 = uptimePercent(days.slice(-30), site, since, MONITORING_START, today);
      const label = (p) => (loading ? "Loading" : p === null ? "No data yet" : `${p.toFixed(2)}% uptime`);
      const uptime = label(pct);
      const { bars: dayButtons, move } = dayBars(component, site, issues, days, loading);
      const bars = el("div", {
        class: "bars",
        role: "group",
        "aria-label": `${component.name}: ${uptime} over the past ${DAYS} days, day by day`,
      }, dayButtons);
      bars.addEventListener("keydown", move);
      return el("div", { class: "component" }, [
        el("div", { class: "component-head" }, [
          el("div", { class: "component-name" }, [
            document.createTextNode(component.name),
            el("small", { class: "mono", text: component.host }),
          ]),
          el("span", { class: "pill", dataset: { state: loading ? "none" : state }, text: loading ? "Loading" : STATE_TEXT[state] }),
        ]),
        bars,
        el("div", { class: "bars-foot mono" }, [
          el("span", {}, [el("span", { class: "from-90", text: `${DAYS} days ago` }), el("span", { class: "from-30", text: "30 days ago" })]),
          el("span", { class: "rule" }),
          // Narrow screens show only the last 30 bars, so the figure matches.
          el("span", { class: "pct" }, [el("span", { class: "from-90", text: uptime }), el("span", { class: "from-30", text: label(pct30) })]),
          el("span", { class: "rule" }),
          el("span", { text: "Today" }),
        ]),
      ]);
    }),
  ]));
  $("groups").replaceChildren(...groups);
  hideTip();
}

function renderHistory(issues) {
  const days = lastDays(HISTORY_DAYS).reverse();
  const byDay = new Map();
  for (const issue of issues) {
    const key = dayKey(new Date(issue.created_at));
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(issue);
  }
  // Runs of quiet days collapse into one row, newest first.
  const rows = [];
  let quiet = [];
  const flush = () => {
    if (!quiet.length) return;
    const label = quiet.length === 1
      ? formatDay(quiet[0])
      : `${formatDay(quiet[quiet.length - 1]).replace(/,? \d{4}$/, "")} – ${formatDay(quiet[0])}`;
    rows.push(el("li", { class: "day" }, [
      el("h3", { class: "day-date mono", text: label }),
      el("p", { class: "day-empty", text: "No incidents reported." }),
    ]));
    quiet = [];
  };
  for (const d of days) {
    const dayIssues = byDay.get(d) || [];
    if (!dayIssues.length) { quiet.push(d); continue; }
    flush();
    rows.push(el("li", { class: "day" }, [
      el("h3", { class: "day-date mono", text: formatDay(d) }),
      el("ol", { class: "incidents" }, dayIssues.map(incidentNode)),
    ]));
  }
  flush();
  $("history-list").replaceChildren(...rows);
}

// What one day bar says: the day, its downtime and its incidents.
function dayDetails(component, site, issues, day, state) {
  const minutes = site && site.dailyMinutesDown ? site.dailyMinutesDown[day] || 0 : 0;
  const text = state === "none" ? "No data for this day."
    : state === "ok" ? "No downtime recorded."
    : `Down for ${minutesText(minutes)}.`;
  const incidents = issues
    .filter((i) => dayKey(new Date(i.created_at)) === day && i.labels.some((l) => component.checks.includes(l.name)))
    .map((i) => cleanTitle(i.title));
  return { day: formatDay(day), text, incidents };
}

function showTip(bar, details) {
  const tip = $("tip");
  tip.replaceChildren(
    el("strong", { text: details.day }),
    document.createTextNode(details.text),
    ...details.incidents.map((text) => el("div", { text })),
  );
  tip.hidden = false;
  const r = bar.getBoundingClientRect();
  const w = tip.offsetWidth;
  const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
  tip.style.left = `${left}px`;
  tip.style.top = `${Math.max(8, r.top - tip.offsetHeight - 8)}px`;
}

function hideTip() { $("tip").hidden = true; }

// The day bars of one service: one Tab stop, then the arrow keys, Home and
// End move from day to day. Hover, focus and tap show the day's details.
function dayBars(component, site, issues, days, loading) {
  const bars = days.map((day, i) => {
    const state = loading ? "none" : dayState(day, component, site);
    const details = dayDetails(component, site, issues, day, state);
    const bar = el("button", {
      type: "button",
      class: "bar",
      tabindex: i === days.length - 1 ? "0" : "-1",
      "aria-label": [`${details.day}: ${loading ? "Loading" : details.text}`, ...details.incidents].join(" "),
      dataset: { state },
    });
    if (!loading) {
      bar.addEventListener("mouseenter", () => showTip(bar, details));
      bar.addEventListener("mouseleave", hideTip);
      bar.addEventListener("focus", () => showTip(bar, details));
      bar.addEventListener("click", () => showTip(bar, details));
      bar.addEventListener("blur", hideTip);
    }
    return bar;
  });
  const move = (event) => {
    if (event.key === "Escape") { hideTip(); return; }
    // Narrow screens show only the last 30 bars.
    const shown = bars.filter((bar) => bar.offsetParent !== null);
    const at = shown.indexOf(document.activeElement);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: shown.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    const next = shown[Math.min(Math.max(to, 0), shown.length - 1)];
    for (const bar of bars) bar.tabIndex = bar === next ? 0 : -1;
    next.focus();
  };
  return { bars, move };
}

// Only when no snapshot exists at all (snapshot.js missing and nothing
// cached): draw every block at its final size so nothing below moves when the
// real content replaces it.
function renderSkeleton() {
  $("now-rows").replaceChildren(...GROUPS.flatMap((g) => g.items).map((c) => el("li", { class: "row", dataset: { state: "none" } }, [
    el("span", { class: "mark", "aria-hidden": "true" }),
    el("span", { class: "name" }, [document.createTextNode(c.name), el("small", { text: c.host })]),
    el("span", { class: "state", text: "Loading" }),
  ])));
  renderComponents([], [], true);
  $("history-list").replaceChildren(el("li", { class: "day" }, [
    el("h3", { class: "day-date mono", text: "Past 14 days" }),
    el("p", { class: "day-empty", text: "Loading incidents" }),
  ]));
}

function render(sites, issues, checkedAt) {
  const open = issues.filter((i) => i.state === "open");
  renderHero(sites, open, checkedAt);
  renderActive(open);
  renderComponents(sites, issues);
  renderHistory(issues);
}

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCache(snapshot) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Storage full or blocked: the build-time snapshot still covers the next visit.
  }
}

// The first check day of each site, read live from history/<slug>.yml.
async function loadSince() {
  const slugs = GROUPS.flatMap((g) => g.items.flatMap((c) => c.checks));
  const found = await Promise.all(slugs.map(async (slug) => {
    const url = HISTORY_YML(slug);
    if (!url) return [slug, null];
    try {
      const res = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
      return [slug, res.ok ? parseStartTime(await res.text()) : null];
    } catch {
      return [slug, null];
    }
  }));
  const since = {};
  for (const [slug, day] of found) if (day) since[slug] = day;
  return since;
}

// When the checks last ran, or null when GitHub cannot say.
async function loadLastCheck() {
  try {
    const res = await fetch(RUNS_URL, { headers: { Accept: "application/vnd.github+json" } });
    return res.ok ? parseLastCheck(await res.json()) : null;
  } catch {
    return null;
  }
}

// The data last drawn, so a failed refresh keeps showing it.
let LAST = null;

async function load() {
  let sites = null;
  let issues = null;
  try {
    const res = await fetch(`${SUMMARY_URL}?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    sites = Array.isArray(data) ? data : [];
  } catch {
    sites = null;
  }
  try {
    const res = await fetch(ISSUES_URL, { headers: { Accept: "application/vnd.github+json" } });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) issues = data.filter((i) => !i.pull_request);
    }
  } catch {
    // GitHub's API unreachable or rate limited: keep the incidents last shown.
  }
  if (sites === null) {
    if (LAST) {
      // Keep the last known state on screen; its check time says how old it is.
      render(LAST.sites, issues !== null ? issues : LAST.issues, LAST.checkedAt);
      return;
    }
    render([], issues || [], null);
    // Nothing to show yet: say so in the panel too, not "Not live yet".
    $("updated").textContent = "";
    $("panel-pill").textContent = "Unavailable";
    $("foot-left").textContent = "Retrying every 5 minutes";
    $("foot-right").textContent = "";
    document.querySelectorAll("#now-rows .state").forEach((node) => { node.textContent = "Unknown"; });
    $("headline").textContent = "Status data could not be loaded.";
    $("lede").replaceChildren(
      document.createTextNode("Try again in a minute, or see the incidents on "),
      el("a", { href: `https://github.com/${REPO}/issues`, text: "GitHub" }),
      document.createTextNode("."),
    );
    return;
  }
  SINCE = { ...SINCE, ...(await loadSince()) };
  const finalIssues = issues !== null ? issues : LAST ? LAST.issues : [];
  const checkedAt = (await loadLastCheck()) || (LAST ? LAST.checkedAt : null);
  LAST = { sites, issues: finalIssues, checkedAt };
  writeCache({ at: new Date().toISOString(), checkedAt, sites, issues: finalIssues, since: SINCE });
  render(sites, finalIssues, checkedAt);
}

const initial = pickSnapshot([window.__STATUS_SNAPSHOT, readCache()]);
if (initial) {
  SINCE = initial.since;
  LAST = { sites: initial.sites, issues: initial.issues, checkedAt: initial.checkedAt };
  render(LAST.sites, LAST.issues, LAST.checkedAt);
} else {
  renderSkeleton();
}
window.addEventListener("scroll", hideTip, { passive: true });
load();
setInterval(load, 5 * 60 * 1000);

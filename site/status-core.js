// Pure helpers for the status page, shared by the browser (window.OhcStatus)
// and the Node tests (module.exports). No DOM access here.
"use strict";

(function (root) {
  // A day with this many minutes down or more is a major outage.
  const MAJOR_MINUTES = 60;

  // YYYY-MM-DD in UTC, the key Upptime uses for daily downtime.
  function dayKey(date) {
    return date.toISOString().slice(0, 10);
  }

  // Upptime writes `startTime: 2026-11-20T10:05:00.000Z` into
  // history/<slug>.yml when a check first runs. Returns the day key, or null.
  function parseStartTime(yaml) {
    if (typeof yaml !== "string") return null;
    const match = yaml.match(/^startTime:\s*["']?(\d{4}-\d{2}-\d{2})T[^\s"']*["']?\s*$/m);
    if (!match) return null;
    const day = match[1];
    return Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? null : day;
  }

  // The first day with real check data for one site: the later of the
  // monitoring start and the site's own first check. Upptime records only
  // days with downtime, so a day without an entry counts as checked only
  // from that first check on. Without a known first check, only days with a
  // downtime entry and (when the site reports a status) today are real.
  //
  //   day:      YYYY-MM-DD
  //   site:     the site's row from history/summary.json, or undefined
  //   since:    the site's first check day, or null
  //   start:    the day production monitoring began
  //   today:    today's day key
  function dayState(day, site, since, start, today) {
    if (!site || day < start || day > today) return "none";
    const downtime = site.dailyMinutesDown && typeof site.dailyMinutesDown === "object" ? site.dailyMinutesDown : {};
    const recorded = Object.prototype.hasOwnProperty.call(downtime, day);
    const minutes = recorded ? Number(downtime[day]) || 0 : 0;
    const checked = recorded || (since ? day >= since : day === today);
    if (!checked) return "none";
    if (minutes >= MAJOR_MINUTES) return "major";
    if (minutes > 0) return "partial";
    return "ok";
  }

  // Uptime over the days that have real data, or null when there are none.
  function uptimePercent(days, site, since, start, today) {
    const tracked = days.filter((d) => dayState(d, site, since, start, today) !== "none");
    if (!tracked.length) return null;
    const downtime = (site && site.dailyMinutesDown) || {};
    const down = tracked.reduce((sum, d) => sum + Math.min(1440, Number(downtime[d]) || 0), 0);
    return 100 * (1 - down / (tracked.length * 1440));
  }

  function isSnapshot(value) {
    return Boolean(value) && typeof value === "object" && Array.isArray(value.sites) &&
      typeof value.at === "string" && !Number.isNaN(Date.parse(value.at));
  }

  // The newest valid snapshot of the candidates (build-time or cached).
  function pickSnapshot(candidates) {
    let best = null;
    for (const c of candidates) {
      if (!isSnapshot(c)) continue;
      if (!best || Date.parse(c.at) > Date.parse(best.at)) best = c;
    }
    if (!best) return null;
    return {
      at: best.at,
      checkedAt: typeof best.checkedAt === "string" && !Number.isNaN(Date.parse(best.checkedAt)) ? best.checkedAt : null,
      sites: best.sites,
      issues: Array.isArray(best.issues) ? best.issues : [],
      since: best.since && typeof best.since === "object" ? best.since : {},
    };
  }

  // A check older than this no longer says how the services are doing now.
  const STALE_MINUTES = 30;

  // When the newest completed check ran, from GitHub's list of workflow runs.
  // Upptime writes to the repository only when a status changes, so the files
  // there cannot tell. Returns an ISO time, or null.
  function parseLastCheck(body) {
    const runs = body && typeof body === "object" && Array.isArray(body.workflow_runs) ? body.workflow_runs : [];
    let newest = null;
    for (const run of runs) {
      const at = run && run.conclusion === "success" && typeof run.updated_at === "string" ? Date.parse(run.updated_at) : NaN;
      if (!Number.isNaN(at) && (newest === null || at > newest)) newest = at;
    }
    return newest === null ? null : new Date(newest).toISOString();
  }

  // Whole minutes since the last check, or null when its time is unknown.
  function checkAge(checkedAt, now) {
    const at = typeof checkedAt === "string" ? Date.parse(checkedAt) : NaN;
    return Number.isNaN(at) ? null : Math.max(0, Math.floor((now.getTime() - at) / 60000));
  }

  function minutesText(minutes) {
    if (minutes < 60) return `${minutes} min`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }

  // One row can rest on several checks (the hosted sign-in page and the API
  // it calls). It is as bad as its worst check, on each day too.
  function combineChecks(sites, slugs) {
    const found = sites.filter((s) => s && slugs.includes(s.slug));
    if (!found.length) return undefined;
    const rank = (s) => (s.status === "down" ? 2 : s.status === "degraded" ? 1 : 0);
    const worst = found.reduce((a, b) => (rank(b) > rank(a) ? b : a));
    const dailyMinutesDown = {};
    for (const s of found) {
      for (const [day, minutes] of Object.entries(s.dailyMinutesDown || {})) {
        dailyMinutesDown[day] = Math.max(dailyMinutesDown[day] || 0, Number(minutes) || 0);
      }
    }
    return { ...worst, slug: slugs[0], dailyMinutesDown };
  }

  // The first check day of a row: the earliest of its checks, or null.
  function combineSince(since, slugs) {
    return slugs.map((slug) => since[slug]).filter(Boolean).sort()[0] || null;
  }

  // The words of the hero and the live panel.
  //
  //   states:    the state of each row ("ok", "partial", "major" or "none")
  //   incidents: the state of each open incident ("partial" or "major")
  //   monitored: false until production monitoring starts
  //   age:       minutes since the last check, or null when unknown
  function heroText({ states, incidents, monitored, age }) {
    if (!monitored) {
      return {
        state: "none",
        headline: "Monitoring starts at launch.",
        lede: "OhAuthCat's production services are not live yet. From launch, every service is checked and its history shows here.",
        pill: "Not live yet",
        foot: "Checks start at launch",
        warning: null,
      };
    }
    const stale = age === null || age > STALE_MINUTES;
    const warning = !stale ? null : age === null
      ? "The time of the last check could not be loaded. A newer problem may not show here yet."
      : `The last check was ${minutesText(age)} ago. A newer problem may not show here yet.`;
    const down = states.filter((s) => s === "major").length;
    const degraded = states.filter((s) => s === "partial").length;
    const count = (n, word) => (n === 1 ? `1 service ${word}` : `${n} services ${word}`);
    if (down) {
      return {
        state: "major",
        headline: "Some systems are down.",
        lede: incidents.length
          ? "We know and we're working on it. The details and updates are under Active incidents below."
          : "Our checks can't reach every service. The list shows which ones.",
        pill: "Outage",
        foot: count(down, "down"),
        warning,
      };
    }
    if (degraded) {
      return {
        state: incidents.includes("major") ? "major" : "partial",
        headline: "Some systems are degraded.",
        lede: incidents.length
          ? "Some requests are slower or failing. The details are under Active incidents below."
          : "Some requests are slower than usual. The list shows which services.",
        pill: "Degraded",
        foot: count(degraded, "degraded"),
        warning,
      };
    }
    if (incidents.length) {
      return {
        state: incidents.includes("major") ? "major" : "partial",
        headline: "We're working on an incident.",
        lede: "Our automatic checks pass, but we have an open incident. The details and updates are under Active incidents below.",
        pill: "Incident",
        foot: "Active incident",
        warning,
      };
    }
    return {
      state: "ok",
      headline: stale ? "No known problems." : "All systems operational.",
      lede: stale
        ? "Every service was working normally at the last check."
        : "Sign-in, directory sync, the management API, the dashboard and the setup portal are all working normally.",
      pill: stale ? "Last check passed" : "All operational",
      foot: "Every check passed",
      warning,
    };
  }

  const api = {
    MAJOR_MINUTES, STALE_MINUTES, dayKey, parseStartTime, dayState, uptimePercent, pickSnapshot,
    parseLastCheck, checkAge, minutesText, combineChecks, combineSince, heroText,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.OhcStatus = api;
})(this);

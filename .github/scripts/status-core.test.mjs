// Run with: node --test .github/scripts/status-core.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { dayState, uptimePercent, parseStartTime, pickSnapshot, parseLastCheck, checkAge, minutesText, combineChecks, combineSince, heroText } = require("../../site/status-core.js");

const START = "2026-11-03";
const TODAY = "2026-11-20";
const site = { slug: "scim", status: "up", dailyMinutesDown: { "2026-11-18": 12, "2026-11-19": 90 } };

test("a site with no check data has no history, not 100%", () => {
  assert.equal(dayState("2026-11-10", undefined, null, START, TODAY), "none");
  const empty = { slug: "scim", status: "up", dailyMinutesDown: {} };
  assert.equal(dayState("2026-11-10", empty, null, START, TODAY), "none");
  assert.equal(uptimePercent(["2026-11-10", "2026-11-11"], empty, null, START, TODAY), null);
});

test("without a first check day only recorded days and today are real", () => {
  assert.equal(dayState("2026-11-17", site, null, START, TODAY), "none");
  assert.equal(dayState("2026-11-18", site, null, START, TODAY), "partial");
  assert.equal(dayState("2026-11-19", site, null, START, TODAY), "major");
  assert.equal(dayState(TODAY, site, null, START, TODAY), "ok");
});

test("from the first check day on, a day without downtime is ok", () => {
  assert.equal(dayState("2026-11-14", site, "2026-11-15", START, TODAY), "none");
  assert.equal(dayState("2026-11-15", site, "2026-11-15", START, TODAY), "ok");
  const pct = uptimePercent(["2026-11-14", "2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", TODAY], site, "2026-11-15", START, TODAY);
  assert.ok(Math.abs(pct - 100 * (1 - 102 / (6 * 1440))) < 1e-9);
});

test("days before monitoring began or in the future have no data", () => {
  assert.equal(dayState("2026-11-01", site, "2026-10-01", START, TODAY), "none");
  assert.equal(dayState("2026-11-21", site, "2026-10-01", START, TODAY), "none");
});

test("parses Upptime's startTime and rejects anything else", () => {
  assert.equal(parseStartTime("url: x\nstartTime: 2026-11-20T10:05:00.000Z\n"), "2026-11-20");
  assert.equal(parseStartTime("startTime: '2026-11-20T10:05:00Z'"), "2026-11-20");
  assert.equal(parseStartTime("lastUpdated: 2026-11-20T10:05:00Z"), null);
  assert.equal(parseStartTime(""), null);
  assert.equal(parseStartTime(undefined), null);
});

test("picks the newest valid snapshot", () => {
  const older = { at: "2026-11-19T00:00:00Z", sites: [site] };
  const newer = { at: "2026-11-20T00:00:00Z", sites: [], issues: [{ title: "x" }], since: { scim: "2026-11-15" } };
  const picked = pickSnapshot([older, newer, null, { at: "nope", sites: [] }, { at: "2026-12-01T00:00:00Z" }]);
  assert.equal(picked.at, newer.at);
  assert.deepEqual(picked.since, { scim: "2026-11-15" });
  assert.equal(picked.issues.length, 1);
  assert.deepEqual(pickSnapshot([older]).issues, []);
  assert.equal(pickSnapshot([undefined, "x"]), null);
});

test("a snapshot keeps a valid check time only", () => {
  const at = "2026-11-20T00:00:00Z";
  assert.equal(pickSnapshot([{ at, sites: [], checkedAt: at }]).checkedAt, at);
  assert.equal(pickSnapshot([{ at, sites: [], checkedAt: "x" }]).checkedAt, null);
  assert.equal(pickSnapshot([{ at, sites: [] }]).checkedAt, null);
});

test("reads the newest successful check from GitHub's run list", () => {
  const run = (updated_at, conclusion = "success") => ({ updated_at, conclusion });
  assert.equal(parseLastCheck({ workflow_runs: [run("2026-11-20T01:00:00Z"), run("2026-11-20T02:00:00Z"), run("2026-11-20T03:00:00Z", "failure"), null, run("x")] }), "2026-11-20T02:00:00.000Z");
  assert.equal(parseLastCheck({ workflow_runs: [] }), null);
  assert.equal(parseLastCheck(null), null);
  assert.equal(parseLastCheck({ message: "rate limited" }), null);
});

test("counts the age of a check and never goes below zero", () => {
  const now = new Date("2026-11-20T10:00:00Z");
  assert.equal(checkAge("2026-11-20T09:29:30Z", now), 30);
  assert.equal(checkAge("2026-11-20T10:01:00Z", now), 0);
  assert.equal(checkAge(null, now), null);
  assert.equal(checkAge("nope", now), null);
  assert.deepEqual([minutesText(5), minutesText(60), minutesText(65)], ["5 min", "1 h", "1 h 5 min"]);
});

test("a row with two checks is as bad as the worse one", () => {
  const page = { slug: "page", status: "up", dailyMinutesDown: { "2026-11-18": 5, "2026-11-19": 9 } };
  const api = { slug: "api", status: "down", dailyMinutesDown: { "2026-11-18": 12 } };
  const row = combineChecks([page, api], ["page", "api"]);
  assert.equal(row.status, "down");
  assert.equal(row.slug, "page");
  assert.deepEqual(row.dailyMinutesDown, { "2026-11-18": 12, "2026-11-19": 9 });
  assert.equal(combineChecks([page, { ...api, status: "degraded" }], ["page", "api"]).status, "degraded");
  assert.equal(combineChecks([page], ["page", "api"]).status, "up");
  assert.equal(combineChecks([page], ["other"]), undefined);
  assert.equal(combineSince({ page: "2026-11-26", api: "2026-12-28" }, ["page", "api"]), "2026-11-26");
  assert.equal(combineSince({}, ["page"]), null);
});

const hero = (over) => heroText({ states: ["ok", "ok"], incidents: [], monitored: true, age: 5, ...over });

test("says all is well only after a recent check", () => {
  assert.equal(hero({}).headline, "All systems operational.");
  assert.equal(hero({ age: 30 }).warning, null);
  const old = hero({ age: 408 });
  assert.equal(old.headline, "No known problems.");
  assert.match(old.warning, /^The last check was 6 h 48 min ago\./);
  assert.match(hero({ age: null }).warning, /could not be loaded/);
});

test("counts services only when a check found some", () => {
  assert.equal(hero({ states: ["major", "ok"] }).foot, "1 service down");
  assert.equal(hero({ states: ["major", "major"], incidents: ["major"] }).foot, "2 services down");
  assert.equal(hero({ states: ["partial", "ok"] }).foot, "1 service degraded");
  for (const incident of ["major", "partial"]) {
    const text = hero({ incidents: [incident] });
    assert.equal(text.foot, "Active incident");
    assert.equal(text.state, incident);
    assert.doesNotMatch(text.headline, /down|degraded/);
  }
});

test("an outage no incident describes yet does not point to one", () => {
  assert.doesNotMatch(hero({ states: ["major"] }).lede, /Active incidents/);
  assert.match(hero({ states: ["major"], incidents: ["major"] }).lede, /Active incidents/);
});

test("before launch there is no check to be late", () => {
  const text = hero({ monitored: false, age: null });
  assert.equal(text.state, "none");
  assert.equal(text.warning, null);
});

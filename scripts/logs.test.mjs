import { test } from "node:test";
import assert from "node:assert/strict";
import { selectLog, mergeLog, logText, levels } from "../src/eventModel.ts";

const event = (id, overrides = {}) => ({
  id,
  ts: 1767225600123,
  session: 3,
  level: "INFO",
  source: "App",
  message: "DarkBurn started",
  detail: "",
  ...overrides,
});
const page = (events, overrides = {}) => ({
  events,
  limit: 3,
  cleared: 0,
  unsaved: 0,
  session: 3,
  ...overrides,
});
const old = page([
  event(3, {
    level: "ERR",
    source: "USB",
    message: "Read failed",
    detail: "Register 02FE",
  }),
  event(2, { level: "WARN", source: "Import", message: "Check scale" }),
  event(1, { session: 2 }),
]);
test("Search combines source, severity, details and session", () => {
  assert.deepEqual(levels, ["ERR", "WARN", "INFO"]);
  assert.deepEqual(selectLog(old, " 02fe   ERR read ", "USB", true), [
    old.events[0],
  ]);
  assert.deepEqual(selectLog(old, "check", "Import", true), [old.events[1]]);
  assert.equal(selectLog(old, "check", "USB", true).length, 0);
  assert.equal(selectLog(old, "", "", true).length, 2);
  assert.equal(selectLog(old, "", "", false).length, 3);
});
test("Updates respect retention, do not duplicate rows or mutate frozen history", () => {
  const next = mergeLog(old, page([event(5), event(4)]));
  assert.deepEqual(
    next.events.map((e) => e.id),
    [5, 4, 3],
  );
  assert.deepEqual(mergeLog(next, page([event(5), event(4)])), next);
  assert.deepEqual(
    old.events.map((e) => e.id),
    [3, 2, 1],
  );
});
test("Clear retains later entries, even when filters hide them", () => {
  const next = mergeLog(old, page([event(4)], { cleared: 2 }));
  assert.deepEqual(
    next.events.map((e) => e.id),
    [4, 3],
  );
  assert.equal(mergeLog(next, page([], { cleared: 4 })).events.length, 0);
});
test("TXT contains filtered results and full UTC timestamps", () => {
  const txt = logText(selectLog(old, "failed", "", false));
  assert.match(txt, /2026-01-01T00:00:00.123Z.*ERR.*USB.*Read failed.*02FE/);
  assert.doesNotMatch(txt, /Check scale/);
  assert.match(logText([event(1, { ts: 0 })]), /^Legacy/);
});

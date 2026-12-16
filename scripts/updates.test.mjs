import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as policy from "../src/updatePolicy.ts";

const { DAY, UPDATE_DIALOG } = policy;
const initialTime = 1770000000000;
const script = ts.transpileModule(
  readFileSync(new URL("../src/state.ts", import.meta.url), "utf8"),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText;

// Exercise the actual state methods with a fake clock, persistent settings and
// a controlled updater. Never start a webview, touch a machine or fetch a build.
function desktop(storage = {}, release = "1.2.4") {
  let now = initialTime;
  const calls = [];
  const safety = { init: async () => {} };
  const native = async (command, args) => {
    calls.push(command);
    if (command === "check_release")
      return typeof release === "function" ? release() : release;
    if (command === "install_release") {
      assert.equal(args.version, "1.2.4");
      return;
    }
    throw Error("unexpected IPC " + command);
  };
  const modules = {
    "../package.json": { version: "1.2.3" },
    "./updatePolicy": policy,
    "./protection": { safety },
    "./model": {
      desktop: true,
      initial: {},
      mats: [{}],
      id: () => "test",
      get: async (key, fallback) => structuredClone(storage[key] ?? fallback),
      put: async (key, data) => {
        storage[key] = structuredClone(data);
      },
    },
    "./editor": {
      Editor: class {
        finish() {}
        paint() {}
        template() {}
        snapshot() {
          return { title: "test" };
        }
      },
    },
    "./activity": { log() {}, logFailure() {} },
    "./job": {},
    "@tauri-apps/api/core": { invoke: native },
  };
  const context = {
    exports: {},
    Date: class extends Date {
      static now() {
        return now;
      }
    },
    structuredClone,
    require: (name) => modules[name],
    requestAnimationFrame: (fn) => fn(),
    document: { hidden: false, querySelector: () => null },
  };
  runInNewContext(script, context);
  const { studio: s, e } = context.exports;
  return {
    s,
    e,
    safety,
    calls,
    storage,
    document: context.document,
    advance: (ms) => {
      now += ms;
    },
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("fresh install offers an update, never installs automatically, and Later survives a restart", async () => {
  const first = desktop();
  await first.s.init();
  await settle();
  assert.equal(first.s.autoCheck, true);
  assert.equal(first.s.dialog, UPDATE_DIALOG);
  assert.equal(first.s.updates.installed, "1.2.3");
  assert.equal(first.s.release, "1.2.4");
  assert.deepEqual(first.calls, ["check_release"]);
  first.s.deferUpdate();
  const next = desktop(first.storage);
  await next.s.init();
  next.advance(DAY - 1);
  next.s.tickUpdates();
  assert.equal(next.s.dialog, "");
  assert.deepEqual(next.calls, []);
  next.advance(1);
  next.s.tickUpdates();
  next.s.tickUpdates();
  await settle();
  assert.deepEqual(next.calls, ["check_release"]);
  assert.equal(next.s.dialog, UPDATE_DIALOG);
});
test("saved opt-out is honoured and Recheck works repeatedly in Preferences", async () => {
  const { s, calls } = desktop({ settings: { machine: {}, autoCheck: false } });
  await s.init();
  s.tickUpdates();
  assert.deepEqual(calls, []);
  s.open("Preferences");
  await s.checkRelease();
  assert.equal(s.dialog, UPDATE_DIALOG);
  s.deferUpdate();
  assert.equal(s.dialog, "Preferences");
  await s.checkRelease();
  assert.deepEqual(calls, ["check_release", "check_release"]);
  assert.equal(s.autoCheck, false);
});
test("do not displace a dialog, interrupt editing or show a hidden prompt", async () => {
  const { s, e, document, calls } = desktop();
  s.dialog = "Review import";
  await s.init();
  await settle();
  assert.equal(s.dialog, "Review import");
  e.drawing = {};
  s.close();
  s.tickUpdates();
  assert.equal(s.dialog, "");
  e.drawing = undefined;
  document.hidden = true;
  s.tickUpdates();
  assert.equal(s.dialog, "");
  document.hidden = false;
  s.tickUpdates();
  assert.equal(s.dialog, UPDATE_DIALOG);
  assert.equal(calls.length, 1);
});
test("defer until disconnected and gate installation on current version and safety state", async () => {
  const { s, safety, calls, storage } = desktop();
  s.mode = "USB";
  await s.init();
  s.mode = "Offline";
  safety.stopped = true;
  s.tickUpdates();
  assert.deepEqual(calls, []);
  safety.stopped = false;
  s.tickUpdates();
  await settle();
  await s.installRelease("1.2.2");
  safety.armed = true;
  await s.installRelease(s.release);
  assert.deepEqual(calls, ["check_release"]);
  safety.armed = false;
  await s.installRelease(s.release);
  assert.deepEqual(calls, ["check_release", "install_release"]);
  assert.equal(storage.current.title, "test");
});
test("failed checks back off and keep the prior offer until a successful refresh", async () => {
  let result = "1.2.4";
  const { s, calls } = desktop({}, () => {
    if (result === "offline") throw Error("offline");
    return result;
  });
  await s.init();
  await settle();
  s.deferUpdate();
  result = "offline";
  await s.checkRelease();
  s.tickUpdates();
  assert.equal(calls.length, 2);
  assert.equal(s.release, "1.2.4");
  assert.equal(s.checking, false);
  result = null;
  await s.checkRelease();
  assert.equal(s.release, "");
  assert.equal(s.dialog, "");
});
test("opting out during an automatic request suppresses the prompt", async () => {
  let finish;
  const { s } = desktop(
    {},
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await s.init();
  s.setAutoCheck(false);
  finish("1.2.4");
  await settle();
  assert.equal(s.dialog, "");
  assert.equal(s.updates.pending, false);
});
test("changed builds and clocks cannot leave a stuck timer or offer", () => {
  const past = policy.checked(
    policy.restoreHistory("1.2.3", null, initialTime),
    initialTime,
    "1.2.4",
    true,
  );
  for (const [installed, now] of [
    ["1.2.4", initialTime],
    ["1.2.3", initialTime - 1],
  ]) {
    const loaded = policy.restoreHistory(installed, past, now);
    assert.equal(loaded.available, "");
    assert.equal(policy.due(loaded, now), true);
  }
});

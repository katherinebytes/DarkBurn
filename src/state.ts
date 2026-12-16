import { version as installed } from "../package.json";
import {
  checked,
  due,
  restoreHistory,
  canPrompt,
  UPDATE_DIALOG,
  type UpdateHistory,
} from "./updatePolicy";
import { log, logFailure } from "./activity";
import { safety as g, footprint } from "./protection";
import { invoke } from "@tauri-apps/api/core";
import { Editor } from "./editor";
import {
  get,
  put,
  desktop,
  mats,
  Material,
  Doc,
  Machine,
  initial,
  output,
  id,
  mm,
  machineKey,
} from "./model";
import { plan, Job } from "./job";
export const e = new Editor();
export type Entry = {
  id: string;
  date: string;
  doc: Doc;
  seconds: number;
  kind: string;
};
type Sample = {
  warning?: string;
  fields: Record<string, number | string>;
  ms: number;
  raw: any[];
  ts: number;
  source: string;
};
export const studio = {
  refresh: () => {},
  message: "",
  dialog: "",
  arg: null as any,
  advanced: false,
  theme: "dark",
  accent: "#ff9359",
  zen: false,
  panelWidth: 304,
  library: mats,
  prior: [] as Material[],
  entries: [] as Entry[],
  ready: false,
  log,
  timeline: [] as Sample[],
  snapshots: [] as Sample[],
  port: "",
  mode: "Offline",
  errors: 0,
  polling: false,
  autoCheck: true,
  updates: restoreHistory(installed, null, Date.now()),
  manualOffer: false,
  get release() {
    return this.updates.available;
  },
  get updateBlocked() {
    return (
      this.mode !== "Offline" || g.stopped || g.busy || g.armed || this.polling
    );
  },
  updateStatus: "",
  checking: false,
  updating: false,
  saveUpdateHistory() {
    void put("updateHistory", this.updates).catch((reason) =>
      log("Could not save update history", "WARN", "Updates", String(reason)),
    );
  },
  setAutoCheck(enabled: boolean) {
    this.autoCheck = enabled;
    if (!enabled) {
      this.updates.pending = false;
      this.manualOffer = false;
      this.saveUpdateHistory();
    }
    this.saveSettings();
    if (enabled) this.tickUpdates();
  },
  tickUpdates() {
    if (
      !desktop ||
      !this.ready ||
      this.checking ||
      this.updating ||
      this.updateBlocked ||
      this.dialog === UPDATE_DIALOG
    )
      return;
    if (this.autoCheck && due(this.updates, Date.now())) {
      void this.checkRelease(true);
    } else if (this.updates.pending && (this.autoCheck || this.manualOffer)) {
      this.presentUpdate();
    }
  },
  presentUpdate() {
    if (!this.release || this.updateBlocked || this.updating || this.checking)
      return;
    const editing = !!(
      e.drawing ||
      e.temp ||
      e.space ||
      document.activeElement?.matches(
        "input,textarea,select,[contenteditable]",
      ) ||
      document.querySelector("canvas:active,.dragging,[aria-expanded='true']")
    );
    if (!canPrompt(this.dialog, this.manualOffer, editing, document.hidden))
      return;
    this.open(UPDATE_DIALOG, this.dialog);
  },
  deferUpdate() {
    if (this.updating) return;
    this.updates.pending = false;
    this.manualOffer = false;
    this.saveUpdateHistory();
    if (this.arg === "Preferences") this.open("Preferences");
    else this.close();
  },
  async checkRelease(background = false) {
    if (
      !desktop ||
      !this.ready ||
      this.checking ||
      this.updating ||
      this.updateBlocked ||
      (background && (!this.autoCheck || !due(this.updates, Date.now())))
    )
      return;
    this.checking = true;
    this.updateStatus = "";
    this.refresh();
    try {
      const result = await invoke<string | null>("check_release");
      this.updates = checked(
        this.updates,
        Date.now(),
        result,
        !background || this.autoCheck,
      );
      this.manualOffer = !background && !!this.release;
      this.updateStatus = this.release
        ? "DarkBurn " + this.release + " is available."
        : "DarkBurn is up to date.";
      log(this.updateStatus, "INFO", "Updates");
    } catch (err) {
      this.updates = checked(this.updates, Date.now(), undefined, false);
      log("Update check unavailable", "WARN", "Updates", String(err));
      this.updateStatus =
        "Couldn’t check GitHub. You can keep working offline and recheck later.";
    } finally {
      this.checking = false;
      this.saveUpdateHistory();
      this.refresh();
      if (this.updates.pending && (this.autoCheck || this.manualOffer))
        this.presentUpdate();
    }
  },
  async installRelease(version: string) {
    if (
      !desktop ||
      !version ||
      version !== this.release ||
      this.updating ||
      this.checking ||
      this.updateBlocked
    )
      return;
    this.updating = true;
    this.updateStatus = "Saving recovery copy…";
    this.refresh();
    try {
      await this.record("Before update");
      await put("current", e.snapshot());
      this.updateStatus =
        "Downloading and verifying the update. Keep DarkBurn open.";
      this.refresh();
      log("Installing DarkBurn " + version, "INFO", "Updates");
      await invoke("install_release", { version });
    } catch (err) {
      this.updateStatus = "Update stopped. " + String(err);
      log(this.updateStatus, "ERR", "Updates");
    } finally {
      this.updating = false;
      this.refresh();
    }
  },
  last: undefined as Sample | undefined,
  sim: { "Travel speed · µm/s": 150000, "Home speed · µm/s": 10000 },
  simState: "Idle",
  lastSave: "",
  maintenance: [] as string[],
  open(name: string, arg?: any) {
    if (this.updating) return;
    e.finish();
    this.dialog = name;
    this.arg = arg;
    this.refresh();
  },
  close() {
    if (this.updating) return;
    this.dialog = "";
    this.arg = null;
    this.refresh();
    if (this.updates.pending) requestAnimationFrame(() => this.tickUpdates());
  },
  notify(s: string) {
    this.message = s;
    this.refresh();
    clearTimeout(msgTimer);
    msgTimer = window.setTimeout(() => {
      this.message = "";
      this.refresh();
    }, 5000);
  },
  saveSettings() {
    const { advanced, theme, accent, panelWidth } = this;
    void put("settings", {
      advanced,
      autoCheck: this.autoCheck,
      theme,
      accent,
      panelWidth,
      machine: e.machine,
    }).catch(report);
    this.refresh();
    requestAnimationFrame(() => e.paint());
  },
  async init() {
    g.redraw = () => this.refresh();
    g.log = (m, level) => this.log(m, level, "Safety");
    g.halt = () => {
      if (this.dialog === "Review import") {
        this.arg.added.forEach((i) => i.remove());
        e.select([]);
      }
      this.simState = "Idle";
      this.dialog = "";
      this.arg = null;
    };
    await g.init();
    const settings = await get("settings", { machine: initial });
    const { machine, ...rest } = settings;
    Object.assign(this, rest);
    this.autoCheck = this.autoCheck !== false;
    let saved: UpdateHistory | null = null;
    try {
      saved = await get<UpdateHistory | null>("updateHistory", null);
    } catch (error) {
      log(
        "Ignoring unreadable update history",
        "WARN",
        "Updates",
        String(error),
      );
    }
    this.updates = restoreHistory(installed, saved, Date.now());
    e.machine = machine;
    for (const key of [
      "library",
      "entries",
      "prior",
      "snapshots",
      "sim",
      "maintenance",
    ] as const)
      (this as any)[key] = await get(key, this[key]);
    e.mat = structuredClone(this.library[0]);
    const last = await get<Doc | null>("current", null);
    if (last) {
      try {
        e.load(last);
      } catch (err) {
        log(
          "Could not restore the last project",
          "ERR",
          "Storage",
          String(err),
        );
        this.notify("Recovery failed • " + String(err));
        e.reset();
      }
    } else {
      e.title = "North Ridge";
      e.template("North Ridge");
      await put("library", this.library);
    }
    this.ready = true;
    log(
      "Workspace ready",
      "INFO",
      "App",
      this.advanced ? "Advanced" : "Simple",
    );
    this.refresh();
    this.tickUpdates();
  },
  async record(kind = "Revision", seconds = 0) {
    const entry = {
      id: id(),
      kind,
      seconds,
      date: new Date().toLocaleString(),
      doc: e.snapshot(),
    };
    this.entries = [entry, ...this.entries];
    await put("entries", this.entries);
    this.log(kind + " saved • " + e.title, "INFO", "Project");
  },
  async disconnect() {
    if (g.armed || g.busy)
      throw Error("Stop and verify the machine before disconnecting");
    g.framed = "";
    g.setDefault();
    if (desktop) await invoke("disconnect");
    if (this.mode === "Simulator") log("Disconnected", "INFO", "Simulator");
    this.mode = "Offline";
    this.port = "";
    this.refresh();
  },
  usbFailure: "",
  async sample(
    path?: string,
    extended = false,
    probe?: { id: number; policy: string; port: unknown },
  ) {
    if (
      this.updating ||
      g.busy ||
      this.polling ||
      (!path && this.mode === "Offline")
    )
      return;
    this.polling = true;
    try {
      const ts = Date.now();
      let data: Sample;
      if (path === "Simulator" || (!path && this.mode === "Simulator")) {
        const t = ts / 2500;
        data = {
          source: "Simulator",
          ts,
          ms: 2 + Math.sin(t),
          raw: [],
          fields: {
            "Card ID": "SIMULATOR",
            "X range · mm": e.machine.w,
            "Y range · mm": e.machine.h,
            "X position · µm": Math.round(
              e.machine.w * 500 * (1 + Math.sin(t)),
            ),
            "Y position · µm": Math.round(
              e.machine.h * 500 * (1 + Math.cos(t)),
            ),
            "Status bits": this.simState === "Running" ? 1 : 0,
            "Powered · s": Math.floor(performance.now() / 1000),
            Jobs: this.entries.length,
            ...this.sim,
          },
        };
        this.mode = "Simulator";
        this.port = "Simulator";
      } else {
        if (!desktop) throw Error("Open the desktop application for USB");
        if (path) this.usbFailure = "";
        const result = await invoke<Sample>("sample", {
          probe: probe ?? null,
          path: path || null,
          extended,
        });
        data = { ...result, ts, source: path || this.port };
        if (path) {
          this.port = path;
          this.mode = "USB";
        }
      }
      if (this.mode === "USB") {
        g.monitor(data.fields, e.machine);
        if (g.armed && Number(data.fields["Status bits"]) === 2) {
          g.armed = false;
          g.framed = "";
          this.log("Controller reported end of part", "INFO", "Job");
        }
      }
      this.last = data;
      this.timeline = [data, ...this.timeline].slice(0, 180);
      if (path === "Simulator") log("Connected", "INFO", "Simulator");
      if (extended)
        log(
          data.warning || "Snapshot read • " + this.port,
          data.warning ? "WARN" : "INFO",
          "Diagnostics",
        );
      this.refresh();
    } catch (err) {
      if (String(err).includes("Identification cancelled")) {
        this.refresh();
        return;
      }
      this.usbFailure = String(err);
      this.errors++;
      if (g.armed) void g.stop("USB readings lost. Check machine immediately.");
      g.framed = "";
      g.setDefault();
      this.mode = "Offline";
      this.port = "";
      if (!path) log("Communication lost", "ERR", "USB", String(err));
      this.notify(String(err));
    } finally {
      this.polling = false;
    }
  },
  async snapshot() {
    if (this.mode === "Offline") throw Error("Connect first");
    if (this.polling) throw Error("Wait for the current read to finish");
    if (g.busy || g.armed || this.updating)
      throw Error("Wait until the machine is idle");
    await this.sample(undefined, true);
    if (!this.last || (this.mode as string) === "Offline")
      throw Error("Snapshot failed");
    this.snapshots = [this.last, ...this.snapshots].slice(0, 50);
    await put("snapshots", this.snapshots);
    this.notify(this.last.warning || "Snapshot saved locally");
  },
  async panel(command: string, confirm = "") {
    if (command === "Stop") return g.stop();
    if (g.stopped || g.busy) throw Error("Motion locked");
    if (this.mode === "Simulator")
      this.simState =
        command === "Stop"
          ? "Idle"
          : command === "Pause"
            ? "Paused"
            : "Running";
    else if (this.mode === "USB")
      await invoke("panel", {
        command,
        confirm,
        verify: command === "Resume" ? g.verify(e.machine, true) : null,
      });
    else throw Error("No machine connected");
    this.log(this.mode + " • " + command + " requested", "INFO", "Job");
    this.notify("Command sent. Check the machine panel.");
  },
};
let msgTimer = 0,
  saveTimer = 0,
  lastState = "";
class PreflightWarning extends Error {}
export function report(err: unknown) {
  if (!(err instanceof PreflightWarning))
    logFailure(studio.dialog || "Editor", err);
  studio.notify(err instanceof Error ? err.message : String(err));
}
export function run(fn: () => unknown) {
  try {
    const r = fn();
    if (r instanceof Promise) r.catch(report);
  } catch (err) {
    report(err);
  }
}
export function changed() {
  studio.refresh();
  if (!studio.ready) return;
  if (e.history.at(-1) === lastState) {
    clearTimeout(saveTimer);
    return;
  }
  g.framed = "";
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(
    () =>
      run(async () => {
        const state = e.history.at(-1) || "";
        if (!state) return;
        const snapshot = JSON.parse(state);
        const doc: Doc = {
          version: 1,
          drawing: snapshot.drawing,
          ops: snapshot.ops,
          title: snapshot.title,
          material: snapshot.mat,
          machine: e.machine,
          preview: "",
        };
        await put("current", doc);
        lastState = state;
        studio.lastSave = new Date().toLocaleTimeString();
        studio.refresh();
      }),
    220,
  );
}
export async function generate(start = false, confirm = "", reviewed = false) {
  const job = plan(e);
  const errors = [...job.errors, ...g.issues(job, e.machine)];
  if (errors.length) {
    log("Output blocked by preflight", "WARN", "Safety", errors.join(" • "));
    throw new PreflightWarning(errors.join(" • "));
  }
  const verify = g.verify(e.machine, reviewed);
  verify.framed = verify.framed && g.framed === footprint(job, e.machine);
  if (!reviewed) throw Error("Perform the safety checks");
  if (start && g.mode === "All checks" && !verify.framed)
    throw Error("Frame the current artwork before starting");
  const { w: width, h: height, origin } = e.machine;
  const layers = e.ops
    .map((o) => ({
      ...o,
      color: parseInt(o.color.slice(1), 16),
      lines: job.tracks.filter((t) => t.op.id === o.id).map((t) => t.points),
    }))
    .filter((l) => l.lines.length);
  const packet = {
    width,
    height,
    right: origin.includes("right"),
    bottom: origin.includes("Lower"),
    layers,
  };
  if (!desktop) throw Error("Use the desktop app for RD compilation");
  if (start) {
    if (studio.mode !== "USB" || confirm !== "START ZING")
      throw Error("Connect and confirm before running");
    g.busy = true;
    studio.refresh();
    try {
      await invoke("run_job", { job: packet, confirm, verify });
      if (g.stopped) return;
      g.armed = true;
      g.monitorSince = Date.now();
    } finally {
      g.busy = false;
      studio.refresh();
    }
    studio.log("Stream sent • " + e.title, "INFO", "Job");
    studio.close();
    studio.notify("Data written to USB. Check the controller for completion.");
  } else {
    const bytes = await invoke<ArrayBuffer>("rd_file", { job: packet, verify });
    if (await output(e.title + ".rd", new Uint8Array(bytes)))
      studio.log("RD export • " + e.title, "INFO", "Export");
  }
}

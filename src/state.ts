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
  logs: [] as string[],
  timeline: [] as Sample[],
  snapshots: [] as Sample[],
  port: "",
  mode: "Offline",
  errors: 0,
  polling: false,
  autoCheck: false,
  release: "",
  updateStatus: "",
  checking: false,
  updating: false,
  async checkRelease(background = false) {
    if (
      !desktop ||
      this.checking ||
      this.updating ||
      this.mode !== "Offline" ||
      g.stopped ||
      g.busy ||
      g.armed ||
      this.polling
    )
      return;
    this.checking = true;
    this.release = "";
    this.updateStatus = "";
    this.refresh();
    try {
      this.release = (await invoke<string | null>("check_release")) || "";
      this.updateStatus = this.release
        ? "Version " + this.release + " is available."
        : "DarkBurn is up to date.";
      if (background && this.release && !this.dialog && this.mode === "Offline")
        this.notify(this.updateStatus + " Open Preferences to update.");
    } catch {
      this.updateStatus =
        "Couldn’t check GitHub. You can keep working offline and try again later.";
    } finally {
      this.checking = false;
      this.refresh();
    }
  },
  async installRelease(version: string) {
    if (
      !desktop ||
      !version ||
      version !== this.release ||
      this.updating ||
      this.checking ||
      this.mode !== "Offline" ||
      g.stopped ||
      g.busy ||
      g.armed ||
      this.polling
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
      await invoke("install_release", { version });
    } catch (err) {
      this.updateStatus = "Update stopped. " + String(err);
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
  log(s: string) {
    this.logs = [new Date().toLocaleString() + "  " + s, ...this.logs].slice(
      0,
      500,
    );
    void put("logs", this.logs).catch(report);
    this.refresh();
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
    g.log = (m) => this.log(m);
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
    e.machine = machine;
    for (const key of [
      "library",
      "entries",
      "prior",
      "logs",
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
        this.notify("Recovery failed • " + String(err));
        e.reset();
      }
    } else {
      e.title = "North Ridge";
      e.template("North Ridge");
      await put("library", this.library);
    }
    this.ready = true;
    this.refresh();
    if (this.autoCheck) void this.checkRelease(true);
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
    this.log(kind + " saved • " + e.title);
  },
  async disconnect() {
    if (g.armed || g.busy)
      throw Error("Stop and verify the machine before disconnecting");
    g.framed = "";
    g.setDefault();
    if (desktop) await invoke("disconnect");
    this.mode = "Offline";
    this.port = "";
    this.log("Disconnected");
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
          this.log("Controller reported end of part");
        }
      }
      this.last = data;
      this.timeline = [data, ...this.timeline].slice(0, 180);
      if (path || extended)
        this.log((path ? "Connected • " : "Snapshot read • ") + this.port);
      this.refresh();
    } catch (err) {
      if (String(err).includes("Identification cancelled")) {
        this.log("Identification cancelled");
        return;
      }
      this.usbFailure = String(err);
      this.errors++;
      if (g.armed) void g.stop("USB readings lost. Check machine immediately.");
      g.framed = "";
      g.setDefault();
      this.mode = "Offline";
      this.port = "";
      this.log("Communication error • " + String(err));
      report(err);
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
    this.log(this.mode + " • " + command + " requested");
    this.notify("Command sent. Check the machine panel.");
  },
};
let msgTimer = 0,
  saveTimer = 0,
  lastState = "";
export function report(err: unknown) {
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
  if (errors.length) throw Error(errors.join(" • "));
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
    studio.log("Stream sent • " + e.title);
    studio.close();
    studio.notify("Data written to USB. Check the controller for completion.");
  } else {
    const bytes = await invoke<ArrayBuffer>("rd_file", { job: packet, verify });
    if (await output(e.title + ".rd", new Uint8Array(bytes)))
      studio.log("RD export • " + e.title);
  }
}

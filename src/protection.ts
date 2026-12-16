import type { Level } from "./eventModel";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { desktop, Point, Machine, machineKey, get, put, mm } from "./model";
import type { Job } from "./job";
import { offset } from "./editor";
export type Limits = {
  edge: number;
  radius: number;
  power: number;
  speed: number;
  profile: string;
  zones: number[][];
};
export const safety = {
  limits: {
    edge: 0,
    radius: 0,
    power: 0,
    speed: 0,
    profile: "",
    zones: [],
  } as Limits,
  mode: "All checks",
  monitorSince: 0,
  expires: 0,
  skipOpen: false,
  skipPass: false,
  stopped: false,
  epoch: 0,
  busy: false,
  armed: false,
  reason: "",
  response: "",
  framed: "",
  until: 0,
  log: (m: string, level: Level = "INFO") => {},
  redraw: () => {},
  halt: () => {},
  async init() {
    if (desktop) {
      await listen<string>("safety-stop", (ev) => this.latch(ev.payload));
      const state = await invoke<any>("safety_state");
      Object.assign(this, state);
    } else {
      this.limits = await get("limits", this.limits);
      this.stopped = await get("stopped", false);
    }
    if (this.stopped) {
      this.latch("Previous software stop is still active");
      this.log(this.reason, "WARN");
    }
  },
  setDefault() {
    this.mode = "All checks";
    this.expires = 0;
    this.skipOpen = false;
    this.skipPass = false;
  },
  latch(reason: string) {
    this.armed = false;
    this.stopped = true;
    this.reason = reason;
    this.framed = "";
    this.setDefault();
    this.halt();
    this.redraw();
  },
  async stop(reason = "Software stop requested") {
    // Start the native request before touching project history or storage.
    const request = desktop ? invoke("emergency_stop") : put("stopped", true);
    this.response = "Requesting stop…";
    this.latch(reason);
    if (!desktop || reason !== "Software stop requested")
      this.log(reason, "ERR");
    try {
      await request;
      this.response = desktop
        ? "Stop bytes sent. Motion has not been verified."
        : "Simulator stopped.";
    } catch (err) {
      this.response = String(err);
    }
    if (!desktop) this.log(this.response, "WARN");
    this.redraw();
  },
  async reset() {
    if (this.busy || this.response === "Requesting stop…")
      throw Error("Wait for the stop request to finish");
    if (desktop)
      this.epoch = await invoke<number>("reset_stop", { confirm: "RESET" });
    else {
      await put("stopped", false);
      this.epoch++;
    }
    this.stopped = false;
    this.reason = "";
    this.response = "";
    this.log("Software latch reset • no restart");
    this.redraw();
  },
  async configure(
    mode: string,
    password: string,
    limits: Limits,
    open: boolean,
    pass: boolean,
  ) {
    if (this.busy || this.armed)
      throw Error("Finish motion before changing settings");
    const changed = JSON.stringify(this.limits) !== JSON.stringify(limits);
    if (desktop) await invoke("set_safety", { mode, password, limits });
    else {
      if (
        (mode !== "All checks" || changed) &&
        password !== (await get("test-pass", "4321"))
      )
        throw Error("Incorrect password");
      await put("limits", limits);
    }
    this.limits = structuredClone(limits);
    this.mode = mode;
    this.expires = mode === "All checks" ? 0 : Date.now() + 600000;
    this.skipOpen = mode === "Custom" && open;
    this.skipPass = mode === "Custom" && pass;
    this.framed = "";
    this.log(
      "Safety • " +
        mode +
        " • open cuts relaxed " +
        this.skipOpen +
        " • repeat review relaxed " +
        this.skipPass +
        " • " +
        limits.zones.length +
        " fixture zones",
      mode === "All checks" ? "INFO" : "WARN",
    );
  },
  verify(m: Machine, reviewed = false) {
    if (this.stopped || this.busy) throw Error("Motion locked");
    if (this.expires && Date.now() >= this.expires) {
      this.setDefault();
      throw Error("Override expired. Review all checks.");
    }
    if (!m.confirmed || this.limits.profile !== machineKey(m))
      throw Error("Confirm the machine and set local safety limits");
    return {
      epoch: this.epoch,
      mode: this.mode,
      profile: machineKey(m),
      checklist: reviewed,
      framed: this.framed !== "" && this.until > Date.now(),
    };
  },
  monitor(fields: Record<string, number | string>, m: Machine) {
    if (!this.armed || this.stopped || this.busy) return;
    const p = head(fields, m);
    const fail = collision(p, p, m, this.limits);
    if (fail || Number(fields["Status bits"]) & ~0x1000003)
      void this.stop(fail || "Unexpected motion status");
  },
  issues(j: Job, m: Machine) {
    const messages = new Set<string>(),
      l = this.limits;
    if (this.stopped) messages.add("Stop latched");
    if (this.armed || this.busy)
      messages.add("Another job or motion is active");
    if (l.profile !== machineKey(m))
      messages.add("Set measured clearances and machine limits in Safety");
    if (!this.skipOpen && j.warnings.some((w) => w.startsWith("Open cut")))
      messages.add(
        "Open cut paths need review. Close the paths or assign Score.",
      );
    if (!this.skipPass && j.tracks.some((t) => t.op.passes > 1))
      messages.add(
        "Multiple passes need review. Use one pass or authorise a custom review.",
      );
    if (l.profile === machineKey(m)) {
      let last: Point | undefined;
      for (const t of j.tracks) {
        if (t.op.power > l.power || t.op.speed > l.speed)
          messages.add("Speed or power exceeds the local limit");
        for (const point of t.points) {
          const fail = collision(last || point, point, m, l);
          if (fail) messages.add(fail);
          last = point;
        }
      }
    }
    return [...messages];
  },
};
export const head = (f: Record<string, number | string>, m: Machine): Point => {
  const x = Number(f["X position · µm"]) / 1000,
    y = Number(f["Y position · µm"]) / 1000;
  return [
    m.origin.includes("right") ? m.w - x : x,
    m.origin.includes("Lower") ? m.h - y : y,
  ];
};
export function collision(a: Point, b: Point, m: Machine, l: Limits) {
  if (
    [a, b].some(
      ([x, y]) =>
        !isFinite(x + y) ||
        x < l.edge ||
        y < l.edge ||
        x > m.w - l.edge ||
        y > m.h - l.edge,
    )
  )
    return "Path crosses bed clearance";
  for (const z of l.zones) {
    let lo = 0,
      hi = 1;
    for (let k = 0; k < 2; k++) {
      const start = z[k] - l.radius,
        end = z[k] + z[k + 2] + l.radius,
        d = b[k] - a[k];
      if (Math.abs(d) < 1e-10) {
        if (a[k] < start || a[k] > end) {
          lo = 2;
          break;
        }
      } else {
        const x = (start - a[k]) / d,
          y = (end - a[k]) / d;
        lo = Math.max(lo, Math.min(x, y));
        hi = Math.min(hi, Math.max(x, y));
      }
    }
    if (lo <= hi) return "Travel or head crosses a clamp zone";
  }
  return "";
}
export function boundary(job: Job, wrap: boolean, margin: number) {
  const points = job.tracks.flatMap((t) => t.points);
  let x = Infinity,
    y = Infinity,
    r = -Infinity,
    b = -Infinity;
  for (const [u, v] of points) {
    x = Math.min(u, x);
    y = Math.min(v, y);
    r = Math.max(r, u);
    b = Math.max(b, v);
  }
  if (!isFinite(x + y + r + b)) return [];
  if (!wrap || !((r - x) * (b - y)))
    return [
      [x - margin, y - margin],
      [r + margin, y - margin],
      [r + margin, b + margin],
      [x - margin, b + margin],
      [x - margin, y - margin],
    ] as Point[];
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (pts: Point[]) => {
    const h: Point[] = [];
    for (const p of pts) {
      while (h.length >= 2) {
        const a = h[h.length - 2],
          b = h[h.length - 1];
        if ((b[0] - a[0]) * (p[1] - a[1]) > (b[1] - a[1]) * (p[0] - a[0]))
          break;
        h.pop();
      }
      h.push(p);
    }
    return h.slice(0, -1);
  };
  const hull = [...half(sorted), ...half(sorted.reverse())];
  if (hull.length < 3) return boundary(job, false, margin);
  hull.push(hull[0]);
  return margin ? offset([hull], margin)[0] || [] : hull;
}
export function footprint(j: Job, m: Machine) {
  return JSON.stringify([
    machineKey(m),
    boundary(j, false, 0).map((p) => p.map(mm)),
  ]);
}

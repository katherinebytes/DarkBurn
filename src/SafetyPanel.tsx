import { LogViewer } from "./LogViewer";
import React, { useState, useMemo, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  OctagonAlert,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  Plus,
  Scan,
  Play,
} from "lucide-react";
import {
  safety as g,
  collision,
  boundary,
  head,
  footprint,
} from "./protection";
import { e, studio as s, run } from "./state";
import { machineKey, mm, desktop, Point } from "./model";
import { plan, drawJob } from "./job";
import { Modal, Btn, CheckBox, Num, Text, Warn, Select } from "./ui";
export function QuickSafety() {
  return (
    <div className={"safety " + (s.zen ? "zen" : "")}>
      <Btn
        cls={"policy " + (g.mode === "All checks" ? "" : "override")}
        icon={g.mode === "All checks" ? ShieldCheck : ShieldAlert}
        disabled={g.stopped || g.busy || !!s.dialog}
        onClick={() => s.open("Safety")}
        title="Safety"
      >
        {g.mode}
      </Btn>
      <button
        className="estop"
        title="Request a USB stop immediately • F12"
        aria-label="E-STOP"
        onPointerDown={(ev) => {
          if (ev.button === 0) void g.stop();
        }}
        onClick={(ev) => {
          if (!ev.detail) void g.stop();
        }}
      >
        <OctagonAlert size={23} />
        <span>
          E-STOP<small>USB · F12</small>
        </span>
      </button>
    </div>
  );
}
export function StopAlert() {
  const [events, showEvents] = useState(false);
  const [ok, check] = useState(false),
    [word, type] = useState("");
  return (
    <Modal
      title="STOP latched"
      close={() => {}}
      actions={
        <Btn
          disabled={!ok || word !== "RESET" || g.busy}
          cls="outline"
          onClick={async () => {
            await g.reset();
            s.close();
          }}
        >
          Reset software latch
        </Btn>
      }
    >
      <h2 className="red">
        Use the physical emergency stop now if there is any danger.
      </h2>
      <p>{g.reason}</p>
      <Warn>
        {g.response ||
          "This software cannot confirm that the machine has stopped."}
      </Warn>
      <p>
        Check the machine directly. Disconnecting USB does not stop the
        controller. Resetting here never resumes a job.
      </p>
      <CheckBox
        label="I verified motion and laser output have stopped and resolved the cause"
        value={ok}
        onChange={check}
      />
      <Text label="Type RESET" value={word} onChange={type} />
      <details onToggle={(ev) => showEvents(ev.currentTarget.open)}>
        <summary style={{ cursor: "pointer" }}>Recent logs</summary>
        {events && <LogViewer compact />}
      </details>
    </Modal>
  );
}
export function SafetyPanel() {
  const [l, set] = useState(() => structuredClone(g.limits)),
    [pass, password] = useState(""),
    [mode, choose] = useState(g.mode),
    [open, allowOpen] = useState(g.skipOpen),
    [multi, allowMulti] = useState(g.skipPass),
    [checked, check] = useState(false);
  const edited = JSON.stringify(l) !== JSON.stringify(g.limits);
  const need = edited || mode !== "All checks";
  const change = (q: Partial<typeof l>) => {
    set({ ...l, ...q, profile: machineKey(e.machine) });
    check(false);
  };
  return (
    <Modal
      wide
      title="Safety"
      actions={
        <>
          <Btn onClick={() => s.open("Machine setup")}>Machine setup</Btn>
          <div className="spacer" />
          <Btn
            onClick={async () => {
              await g.configure("All checks", "", g.limits, false, false);
              s.close();
            }}
          >
            Restore all checks
          </Btn>
          <Btn
            cls="primary"
            disabled={need && (!pass || !checked)}
            onClick={async () => {
              if (
                edited &&
                (!e.machine.confirmed ||
                  l.profile !== machineKey(e.machine) ||
                  !l.speed ||
                  !l.power ||
                  !l.edge ||
                  !l.radius ||
                  l.edge * 2 >= Math.min(e.machine.w, e.machine.h))
              )
                throw Error("Confirm the ZING and complete all four limits");
              await g.configure(mode, pass, l, open, multi);
              s.close();
              s.notify(
                need ? "Safety settings updated locally" : "All checks on",
              );
            }}
          >
            Apply
          </Btn>
        </>
      }
    >
      <div className="pair">
        <div className="stack">
          <Select
            label="Safety checks"
            value={mode}
            options={["All checks", "Review", "Custom"]}
            onChange={(mode) => {
              choose(mode);
              check(false);
            }}
          />
          <p>
            All checks requires a recent physical frame, closed cut paths and a
            single pass. Review replaces the recent frame requirement with a
            manual placement check.
          </p>
          {mode === "Custom" && (
            <>
              <CheckBox
                value={open}
                onChange={allowOpen}
                label="Allow reviewed open cuts"
              />
              <CheckBox
                value={multi}
                onChange={allowMulti}
                label="Allow reviewed multiple passes"
              />
            </>
          )}
          {mode !== "All checks" && (
            <Warn>
              Manual placement review required. Override expires after 10
              minutes, a stop, disconnection or restart.
            </Warn>
          )}
          <p>
            Always enforced for direct jobs: verified machine and material, head
            travel, fixture clearance, speed and power limits, duplicate checks,
            controller identity and job confirmation.
          </p>
          <Warn>
            The red control requests a USB stop. It can fail or arrive late.
            Keep the physical emergency stop accessible. This app cannot detect
            unexpected objects, smoke, flame, height, lid position or coolant
            failure.
          </Warn>
          {need && (
            <>
              <Text
                type="password"
                label="Safety password"
                value={pass}
                onChange={password}
              />
              <CheckBox
                label="I checked these limits and understand the selected exceptions"
                value={checked}
                onChange={check}
              />
            </>
          )}
        </div>
        <div className="stack">
          <h3>Measured machine limits</h3>
          <p>
            {machineKey(e.machine)} ·{" "}
            {e.machine.confirmed ? "Confirmed" : "Draft"}
          </p>
          <p>
            Use machine-specific limits. Enter the required head-centre setback
            from travel limits and the radius swept by the widest part of the
            head, including clearance.
          </p>
          <div className="pair">
            {["edge", "radius", "speed", "power"].map((k, i) => (
              <Num
                key={k}
                label={
                  [
                    "Edge setback",
                    "Head radius + clearance",
                    "Maximum speed",
                    "Maximum power",
                  ][i]
                }
                value={l[k]}
                min={0.1}
                max={[500, 500, 1250, 100][i]}
                unit={["mm", "mm", "mm/s", "%"][i]}
                onChange={(v) => change({ [k]: v })}
              />
            ))}
          </div>
          <h3>
            Clamp and fixture zones
            <Btn
              icon={Plus}
              title="Add keep-out zone"
              onClick={() => change({ zones: [...l.zones, [0, 0, 10, 10]] })}
            />
          </h3>
          <p>
            Enter rectangles from the upper left of the bed. The path checker
            expands each by the head radius.
          </p>
          {l.zones.map((z, i) => (
            <div className="row" key={i}>
              {["X", "Y", "W", "H"].map((a, k) => (
                <Num
                  key={a}
                  label={a}
                  value={z[k]}
                  min={k > 1 ? 0.1 : 0}
                  onChange={(v) =>
                    change({
                      zones: l.zones.map((r, j) =>
                        j !== i ? r : r.map((n, m) => (m === k ? v : n)),
                      ),
                    })
                  }
                />
              ))}
              <Btn
                icon={Trash2}
                title="Remove fixture"
                onClick={() =>
                  change({ zones: l.zones.filter((_, j) => i !== j) })
                }
              />
            </div>
          ))}
          {l.profile !== machineKey(e.machine) && (
            <Btn cls="outline" onClick={() => change({})}>
              Bind limits to this profile
            </Btn>
          )}
        </div>
      </div>
    </Modal>
  );
}
const questions = [
  "Bed clear, stock flat, clamps mapped and focus height checked",
  "Guards and interlocks intact, cooling and extraction working",
  "Physical emergency stop in reach and continuous supervision in place",
];
export function Checklist({
  frame = false,
  onValid,
}: {
  frame?: boolean;
  onValid: (v: boolean) => void;
}) {
  const labels = [
    ...questions,
    frame
      ? "Laser emission disabled at the machine. XY movement is clear."
      : "Stock, placement, frame and settings physically verified",
  ];
  const [checks, update] = useState<boolean[]>(labels.map(() => false));
  return (
    <div className="stack">
      {labels.map((t, i) => (
        <CheckBox
          key={i}
          label={t}
          value={checks[i]}
          onChange={(v) => {
            const n = checks.slice();
            n[i] = v;
            update(n);
            onValid(n.every(Boolean));
          }}
        />
      ))}
    </div>
  );
}
export function Frame() {
  const [wrap, toggle] = useState(false),
    [margin, set] = useState(0),
    [ok, ready] = useState(false),
    [confirm, type] = useState(""),
    [runId, play] = useState(1);
  const ref = useRef<HTMLCanvasElement>(null),
    m = e.machine;
  const result = useMemo(() => {
    try {
      return plan(e);
    } catch (err) {
      return String(err);
    }
  }, []);
  const pts = useMemo(
    () => (typeof result === "string" ? [] : boundary(result, wrap, margin)),
    [result, wrap, margin],
  );
  const live =
    s.mode === "USB" &&
    s.last?.source === s.port &&
    s.last &&
    Date.now() - s.last.ts < 4000;
  const start = live ? head(s.last!.fields, m) : null;
  const trouble = pts
    .map((b, i) => collision(i ? pts[i - 1] : start || b, b, m, g.limits))
    .find(Boolean);
  const perimeter = pts.reduce(
    (r, p, i) =>
      i ? r + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0,
    0,
  );
  useEffect(() => {
    if (typeof result === "string" || !ref.current || !pts.length) return;
    const c = ref.current,
      ctx = c.getContext("2d")!,
      z = c.width / m.w,
      base = document.createElement("canvas");
    base.width = c.width;
    base.height = c.height;
    drawJob(base, result, e, 1, false, false);
    let id = 0;
    const t = performance.now();
    const line = (q: Point[], color: string, dashed = false) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 3 / z;
      ctx.setLineDash(dashed ? [7 / z, 6 / z] : []);
      ctx.beginPath();
      ctx.moveTo(...q[0]);
      q.slice(1).forEach((p) => ctx.lineTo(...p));
      ctx.stroke();
    };
    function paint(now: number) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(base, 0, 0);
      ctx.scale(z, z);
      ctx.fillStyle = "#e4322844";
      for (const [x, y, w, h] of g.limits.zones)
        ctx.fillRect(
          x - g.limits.radius,
          y - g.limits.radius,
          w + g.limits.radius * 2,
          h + g.limits.radius * 2,
        );
      if (start) line([start, pts[0]], "#365e9e", true);
      line(pts, trouble ? "#d22222" : "#008e72");
      const f = Math.min(1, (now - t) / 4500);
      let left = perimeter * f,
        pt = pts[0];
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i],
          d = Math.hypot(p[0] - pt[0], p[1] - pt[1]);
        if (left < d) {
          pt = [
            pt[0] + ((p[0] - pt[0]) * left) / d,
            pt[1] + ((p[1] - pt[1]) * left) / d,
          ];
          break;
        }
        left -= d;
        pt = p;
      }
      ctx.beginPath();
      ctx.fillStyle = "#e24518";
      ctx.arc(...pt, 7 / z, 0, Math.PI * 2);
      ctx.fill();
      if (f < 1) id = requestAnimationFrame(paint);
    }
    id = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(id);
  }, [pts, runId, trouble]);
  if (typeof result === "string" || pts.length < 4)
    return (
      <Modal title="Frame">
        <Warn>
          {typeof result === "string" ? result : "No output geometry to frame."}
        </Warn>
      </Modal>
    );
  const block =
    trouble ||
    (!live
      ? "Connect the ZING for physical framing."
      : !m.confirmed || g.limits.profile !== machineKey(m)
        ? "Confirm machine and measured limits."
        : pts.length > 512
          ? "Use Rectangle for this complex frame."
          : g.armed
            ? "A job is active."
            : "");
  const startFrame = async () => {
    if (block || !ok || confirm !== "FRAME") return;
    const verify = g.verify(m, ok);
    g.busy = true;
    g.framed = "";
    s.refresh();
    try {
      await invoke("frame", {
        request: {
          points: pts,
          size: [m.w, m.h],
          right: m.origin.includes("right"),
          bottom: m.origin.includes("Lower"),
        },
        verify,
        confirm,
      });
      if (!g.stopped) {
        g.framed = footprint(result, m);
        g.until = Date.now() + 300000;
        s.log("USB frame completed • " + e.title, "INFO", "Job");
        s.close();
        s.notify("Frame positions reported. Check physical placement.");
      }
    } finally {
      g.busy = false;
      s.refresh();
    }
  };
  const x = pts.map((p) => p[0]),
    y = pts.map((p) => p[1]);
  return (
    <Modal
      wide
      title="Frame artwork"
      close={() => {
        if (!g.busy) s.close();
      }}
      actions={
        <>
          <Btn icon={Play} onClick={() => play(runId + 1)}>
            Replay preview
          </Btn>
          <div className="spacer" />
          <Btn disabled={g.busy} onClick={() => s.open("Safety")}>
            Safety
          </Btn>
          <Btn
            icon={Scan}
            cls="primary"
            disabled={!!block || !ok || confirm !== "FRAME" || g.busy}
            onClick={startFrame}
          >
            {g.busy ? "Framing…" : "Move head to frame"}
          </Btn>
        </>
      }
    >
      <div className="preview">
        <div className="stack">
          <canvas
            ref={ref}
            width={1200}
            height={Math.min(3000, Math.round((1200 * m.h) / m.w))}
          />
          <div className="row">
            <div className="switch">
              <Btn
                disabled={g.busy}
                active={!wrap}
                onClick={() => {
                  toggle(false);
                  type("");
                }}
              >
                Rectangle
              </Btn>
              <Btn
                disabled={g.busy}
                active={wrap}
                onClick={() => {
                  toggle(true);
                  type("");
                }}
              >
                Rubber band
              </Btn>
            </div>
            <Num
              disabled={g.busy}
              label="Extra margin"
              min={0}
              max={100}
              unit="mm"
              value={margin}
              onChange={(v) => {
                set(v);
                type("");
              }}
            />
          </div>
          <p>
            Frame covers visible output paths, including kerf. Red shaded areas
            show fixture clearance. The moving dot is a preview.
          </p>
        </div>
        <div className="stack">
          <h3>
            {mm(Math.max(...x) - Math.min(...x))} ×{" "}
            {mm(Math.max(...y) - Math.min(...y))} mm
          </h3>
          <p>
            {mm(perimeter)} mm perimeter · {pts.length - 1} segments
          </p>
          {block ? (
            <Warn>{block}</Warn>
          ) : (
            <>
              <Warn>
                Experimental XY moves. Verify the machine is configured for
                motion without emission. Actual head position is not
                independently sensed.
              </Warn>
              <Checklist frame onValid={ready} />
              <Text label="Type FRAME" value={confirm} onChange={type} />
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

import { LogViewer } from "./LogViewer";
import { readLogs } from "./activity";
import "./machine.css";
import {
  UsbDiagnostics,
  UsbStatus,
  ProbeProgress,
  type UsbInventory,
} from "./UsbDiagnostics";
import { Checklist } from "./SafetyPanel";
import { safety as g } from "./protection";
import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  Cable,
  Download,
  RefreshCw,
  Camera,
  Unplug,
  Usb,
  ChartLine,
  Monitor,
  Cpu,
  Move,
  Zap,
  Fan,
  HardDrive,
  History,
  Terminal,
  Wrench,
  SlidersHorizontal,
  ClipboardList,
  Plug,
  Ruler,
  Settings2,
  ChevronRight,
} from "lucide-react";
import { studio as s, e, run, generate } from "./state";
import { Btn, CheckBox, Text, Num, Select, Warn, Modal } from "./ui";
import { desktop, put, get, output, mm, machineKey } from "./model";
export function Sign() {
  return (
    <svg
      className="warnsign"
      viewBox="0 0 160 144"
      role="img"
      aria-label="Laser radiation hazard"
    >
      <path
        d="M75 10Q80 2 85 10L154 128Q158 137 149 137H11Q2 137 6 128Z"
        fill="#ffda21"
        stroke="#161512"
        strokeWidth="7"
      />
      <g stroke="black" strokeWidth="3.3">
        {Array.from({ length: 16 }, (_, i) => (
          <path
            key={i}
            d={"M80 87v-" + (i % 2 ? 20 : 32)}
            transform={"rotate(" + i * 22.5 + " 80 87)"}
          />
        ))}
        <path d="M80 87h48" />
        <circle cx="80" cy="87" r="7" />
      </g>
    </svg>
  );
}
export function Setup() {
  const [m, set] = useState({ ...e.machine }),
    [which, select] = useState(""),
    [ok, check] = useState(false);
  const [scan, setScan] = useState<UsbInventory | null>(null);
  const [failure, setFailure] = useState("");
  const [request, refresh] = useState(0);
  const ports = scan?.ports || [];
  const port = ports.find((p) => p.path === which);
  const [identifying, setIdentifying] = useState(false);
  const rerun = () => refresh((n) => n + 1);
  const previous = React.useRef("");
  const baseline = React.useRef<UsbInventory | null>(null);
  const [policy, setPolicy] = useState("Balanced");
  const [since, setSince] = useState(0);
  const activeProbe = React.useRef(0);
  const cancel = async () => {
    if (activeProbe.current)
      await invoke("cancel_identify", { id: activeProbe.current });
  };
  useEffect(
    () => () => {
      void cancel().catch(() => {});
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    let timer: number;
    if (s.mode !== "Offline") return;
    async function poll() {
      try {
        const data = desktop
          ? await invoke<UsbInventory>("usb_inventory")
          : {
              platform: "",
              counters: [],
              warnings: [],
              ports: [],
              devices: [],
              hubs: 0,
              error: "USB requires the desktop app",
            };
        if (cancelled) return;
        baseline.current ??= data;
        setScan((old) =>
          JSON.stringify(old) === JSON.stringify(data) ? old : data,
        );
        const fingerprint = JSON.stringify(data.ports);
        if (fingerprint !== previous.current) {
          previous.current = fingerprint;
          select((old) =>
            data.ports.some((p) => p.path === old)
              ? old
              : data.ports[0]?.path || "",
          );
          check(false);
        }
        setFailure("");
      } catch (err) {
        if (cancelled) return;
        setFailure(String(err));
        check(false);
        select("");
        setScan(null);
        previous.current = "";
      }
      if (!cancelled && s.mode === "Offline")
        timer = window.setTimeout(poll, 1500);
    }
    void poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [request, s.mode]);
  const choices = {
    Z6040: [600, 400],
    Z9060: [900, 600],
    Z1390: [1300, 900],
    Custom: [m.w, m.h],
  };
  const live = s.mode === "USB" ? s.last?.fields : null;
  const mismatch =
    live && (live["X range · mm"] !== m.w || live["Y range · mm"] !== m.h);
  return (
    <Modal
      wide
      title="Machine setup"
      actions={
        <>
          <Btn icon={Activity} onClick={() => s.open("Diagnostics", "usb")}>
            Diagnostics
          </Btn>
          <div className="spacer" />
          <Btn onClick={() => s.close()}>Cancel</Btn>
          <Btn
            cls="primary"
            disabled={!!mismatch}
            onClick={() => {
              if (m.confirmed && !m.watts)
                throw Error(
                  "Enter the rated tube power or leave the bed in draft mode",
                );
              if (machineKey(e.machine) !== machineKey(m))
                e.mat = { ...e.mat, approved: false };
              e.machine = m;
              e.commit();
              e.fit();
              s.saveSettings();
              s.close();
              s.log("Machine profile • " + machineKey(m), "INFO", "Machine");
            }}
          >
            Save machine
          </Btn>
        </>
      }
    >
      <div className="pair setup-grid">
        <div className="stack card">
          <h3>
            <Plug size={16} />
            Connection{" "}
            <small>
              <span className={"dot " + s.mode} />
              {s.mode}
            </small>
          </h3>
          {s.mode === "Offline" ? (
            <>
              <p>
                Connect the ZING to its PC USB port and close other laser
                software. You can also practise in the simulator.
              </p>
              <div className="row setup-port">
                <label className="field">
                  <span>USB serial port</span>
                  <select
                    value={which}
                    disabled={!ports.length || identifying}
                    onChange={(ev) => {
                      select(ev.target.value);
                      check(false);
                    }}
                  >
                    {!ports.length && (
                      <option value="">
                        {failure
                          ? "Scan failed"
                          : scan
                            ? "No serial ports found"
                            : "Checking USB…"}
                      </option>
                    )}
                    {ports.map((p) => (
                      <option key={p.path} value={p.path}>
                        {p.path}
                      </option>
                    ))}
                  </select>
                </label>
                <Btn
                  icon={RefreshCw}
                  onClick={rerun}
                  title="Scan USB"
                  disabled={identifying}
                />
              </div>
              <div aria-live="polite">
                {failure && <Warn>USB scan failed • {failure}</Warn>}
                {scan && (
                  <div className="usb-details">
                    <small>
                      Auto-scan on · {scan.devices.length} USB{" "}
                      {scan.devices.length === 1 ? "device" : "devices"} ·{" "}
                      {scan.hubs} {scan.hubs === 1 ? "hub" : "hubs"}
                    </small>
                    {scan.error && (
                      <Warn>
                        USB device inventory unavailable • {scan.error}
                      </Warn>
                    )}
                    {!ports.length && !scan.error && (
                      <p>
                        {!scan.devices.length
                          ? scan.hubs
                            ? "Only a hub is visible. Check the data cable from the hub to the cutter."
                            : "The computer has not registered a USB device. Check the data cable and adapter."
                          : "If the controller appears below, check its serial driver. A USB device alone does not confirm a Ruida connection."}
                      </p>
                    )}
                    <UsbStatus scan={scan} baseline={baseline.current} />
                    {scan.devices.length > 0 && (
                      <details>
                        <summary>Detected USB devices</summary>
                        {scan.devices.map((p) => (
                          <div key={p.id} className="kv">
                            <span>
                              {[p.name, p.driver, p.speed]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                            <strong>{p.vendor}</strong>
                          </div>
                        ))}
                      </details>
                    )}
                    {port && (
                      <p>
                        {[
                          port.product,
                          port.vendor,
                          port.serial,
                          port.driver,
                          port.source,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "No USB identification available"}
                      </p>
                    )}
                    {port?.access === false && (
                      <Warn>
                        Linux detected {which}. Your account needs read and
                        write access to this port. Ask the computer
                        administrator for serial access.
                      </Warn>
                    )}
                  </div>
                )}
              </div>
              {s.usbFailure && !identifying && (
                <Warn>Last connection error · {s.usbFailure}</Warn>
              )}
              {identifying && <ProbeProgress since={since} />}
              {port && port.access !== false && !identifying && (
                <label className="field">
                  <span>Read-only identification</span>
                  <select
                    value={policy}
                    onChange={(ev) => setPolicy(ev.target.value)}
                  >
                    <option value="Once">Once · 500 ms</option>
                    <option value="Balanced">
                      Balanced · up to 3 attempts
                    </option>
                    <option value="Patient">
                      Patient · up to 2.5 s per read
                    </option>
                  </select>
                  <small>
                    Only silent ID and travel range requests are repeated. No
                    automatic reconnection.
                  </small>
                </label>
              )}
              {port && port.access !== false && !identifying && (
                <CheckBox
                  label="This port belongs to the ZING Ruida controller"
                  value={ok}
                  onChange={check}
                />
              )}
              <div className="row">
                <Btn
                  cls="primary"
                  icon={Usb}
                  disabled={
                    !ok ||
                    !port ||
                    port.access === false ||
                    s.polling ||
                    identifying
                  }
                  onClick={async () => {
                    if (!port) return;
                    const id = Date.now();
                    activeProbe.current = id;
                    setSince(id);
                    setIdentifying(true);
                    try {
                      await s.sample(which, false, { port, policy, id });
                    } finally {
                      activeProbe.current = 0;
                      setIdentifying(false);
                      check(false);
                    }
                  }}
                >
                  {identifying ? "Identifying…" : "Identify"}
                </Btn>
                {identifying ? (
                  <Btn onClick={cancel}>Cancel attempt</Btn>
                ) : (
                  <Btn
                    cls="outline"
                    icon={Monitor}
                    disabled={identifying}
                    onClick={() => s.sample("Simulator")}
                  >
                    Use simulator
                  </Btn>
                )}
              </div>
            </>
          ) : (
            <div className="row">
              {live && <strong className="port-name">{s.port}</strong>}
              <Btn
                cls="outline"
                icon={Unplug}
                disabled={g.busy || g.armed}
                onClick={() => s.disconnect()}
              >
                Disconnect {s.mode}
              </Btn>
            </div>
          )}
          {live && (
            <>
              <p>
                Ruida card {live["Card ID"]} · {live["X range · mm"]} ×{" "}
                {live["Y range · mm"]} mm
              </p>
              <Btn
                cls="outline"
                onClick={() =>
                  set({
                    ...m,
                    name: "Custom",
                    w: +live["X range · mm"],
                    h: +live["Y range · mm"],
                    confirmed: false,
                  })
                }
              >
                Use reported dimensions
              </Btn>
            </>
          )}
          {s.mode === "Simulator" && (
            <Warn>Simulated controller. No USB data or physical motion.</Warn>
          )}
          <p>
            Offline design works without a connected controller. Draft
            dimensions are only a reference until you confirm the machine.
          </p>
        </div>
        <div className="stack card">
          <h3>
            <Ruler size={16} />
            Machine profile{" "}
            <small>{m.confirmed ? "Confirmed locally" : "Draft"}</small>
          </h3>
          <Select
            label="ZING model"
            options={Object.keys(choices)}
            value={m.name}
            onChange={(name) =>
              set({
                ...m,
                name,
                w: choices[name][0],
                h: choices[name][1],
                confirmed: false,
              })
            }
          />
          <div className="pair">
            {["w", "h"].map((k, i) => (
              <Num
                key={k}
                label={i ? "Height" : "Width"}
                min={10}
                max={4000}
                value={m[k]}
                unit="mm"
                onChange={(v) =>
                  set({ ...m, name: "Custom", [k]: v, confirmed: false })
                }
              />
            ))}
          </div>
          <Num
            label="Rated tube power"
            min={0}
            max={500}
            value={m.watts}
            unit="W"
            onChange={(v) => set({ ...m, watts: v, confirmed: false })}
          />
          <Select
            label="Machine origin"
            value={m.origin}
            options={["Upper right", "Upper left", "Lower right", "Lower left"]}
            onChange={(origin) => set({ ...m, origin, confirmed: false })}
          />
          <CheckBox
            label="I checked the bed, tube rating and origin against this ZING"
            value={m.confirmed}
            onChange={(confirmed) => set({ ...m, confirmed })}
          />
          {mismatch && (
            <Warn>Controller dimensions disagree with this profile.</Warn>
          )}
        </div>
      </div>
    </Modal>
  );
}
const sections = [
  "Overview",
  "USB & latency",
  "Controller",
  "Motion",
  "Laser",
  "Inputs & outputs",
  "Cooling & extraction",
  "Jobs & storage",
  "Lifetime",
  "Configuration",
  "Logs",
  "Technical capture",
  "Maintenance",
];
const sectionIcons = [
  Activity,
  Cable,
  Cpu,
  Move,
  Zap,
  SlidersHorizontal,
  Fan,
  HardDrive,
  ChartLine,
  Settings2,
  History,
  Terminal,
  Wrench,
];
const patterns = [
  /./,
  /./,
  /card|range/i,
  /position|axis|travel|speed|precision|backlash|acceleration/i,
  /laser/i,
  /I\/O|flags|status/i,
  /cooling|water|extraction/i,
  /flash|document|job|process/i,
  /powered|processing|jobs|travel|laser on/i,
  /flags|speed|range|definition|precision|backlash|mask|acceleration|minimum|maximum|frequency/i,
];
export function Diagnostics() {
  const [idx, tab] = useState(s.arg === "usb" ? 1 : s.arg === "logs" ? 10 : 0),
    [q, search] = useState(""),
    [note, set] = useState(""),
    [snap, select] = useState(-1),
    [metric, graph] = useState("USB latency");
  const source = snap >= 0 ? s.snapshots[snap] : s.last,
    stale = !source || s.mode === "Offline" || Date.now() - source.ts > 4500;
  const fields = source?.fields || {},
    rows = Object.entries(fields).filter(
      ([key]) =>
        (patterns[idx] || /./).test(key) &&
        key.toLowerCase().includes(q.toLowerCase()),
    );
  const recent = s.timeline
    .filter((a) => a.source === source?.source && a.ts <= source.ts)
    .slice(0, 90)
    .reverse();
  const nums = recent
    .map((a) => (metric === "USB latency" ? a.ms : Number(a.fields[metric])))
    .filter(Number.isFinite);
  const min = Math.min(0, ...nums);
  const max = Math.max(min + 1, ...nums);
  const content = React.useRef<HTMLDivElement>(null);
  const sampleLabel =
    snap >= 0
      ? "Saved snapshot"
      : stale
        ? "Last reading"
        : source?.source === "Simulator"
          ? "Simulated"
          : "USB";
  const isSample = idx < 10 || idx === 11;
  const all = {
    mode: s.mode,
    last: s.last,
    snapshots: s.snapshots,
    recent: s.timeline,
    maintenance: s.maintenance,
  };
  const unavailable = [
    "",
    "",
    "Firmware version requires panel verification.",
    "Positions are raw controller coordinates.",
    "Optical output and tube current are not measured by this connection.",
    "The enable mask is configuration data. Door and interlock states are unavailable.",
    "Confirm water circulation and extraction at the machine. No flow or temperature reading is available.",
    "File names and per-job progress are unavailable.",
    "Values without confirmed units appear as raw counts.",
  ];
  return (
    <Modal
      wide
      title="Diagnostics"
      actions={
        <>
          <Btn icon={Usb} onClick={() => s.open("Machine setup")}>
            Machine setup
          </Btn>
          <Btn
            icon={Download}
            onClick={async () => {
              const logs = await readLogs();
              return output(
                "DarkBurn-diagnostics.json",
                JSON.stringify(
                  {
                    ...all,
                    events: logs.events,
                    logStorageWarning: logs.problem,
                    unsavedLogs: logs.unsaved,
                  },
                  null,
                  2,
                ),
              );
            }}
          >
            Export report
          </Btn>
          <div className="spacer" />
          <Btn
            cls="outline"
            icon={Camera}
            disabled={s.mode === "Offline" || g.armed || g.busy}
            onClick={async () => {
              await s.snapshot();
              select(0);
            }}
          >
            Capture snapshot
          </Btn>
        </>
      }
    >
      <div className="split diagnostic-grid">
        <div className="side">
          {sections.map((name, i) => (
            <Btn
              active={i === idx}
              aria-pressed={i === idx}
              icon={sectionIcons[i]}
              key={name}
              onClick={() => {
                tab(i);
                search("");
                if (content.current) content.current.scrollTop = 0;
              }}
            >
              {name}
            </Btn>
          ))}
        </div>
        <div className="stack" ref={content}>
          <div className="row">
            <span className={"dot " + s.mode} />
            <h2>{sections[idx]}</h2>
            <div className="spacer" />
            <strong>
              {s.mode} {s.mode === "Simulator" ? s.simState : ""}
            </strong>
          </div>
          {idx === 1 && <UsbDiagnostics />}
          {isSample && (
            <>
              <div className="row">
                <select
                  aria-label="Reading source"
                  style={{ width: "auto", maxWidth: "100%" }}
                  value={snap}
                  onChange={(ev) => select(+ev.target.value)}
                >
                  <option value={-1}>Latest readings</option>
                  {s.snapshots.map((a, i) => (
                    <option key={a.ts} value={i}>
                      {a.source} · {new Date(a.ts).toLocaleString()}
                    </option>
                  ))}
                </select>
                <small>
                  {source
                    ? sampleLabel +
                      " · " +
                      new Date(source.ts).toLocaleTimeString()
                    : "No sample"}
                </small>
              </div>
              {source?.warning && <Warn>{source.warning}</Warn>}
              {snap < 0 && stale && (
                <Warn>
                  {s.mode === "Offline"
                    ? "Offline. Connect a controller or use the simulator in Machine setup."
                    : "Waiting for a fresh reading."}
                  {source && " Displayed readings are stale."}
                </Warn>
              )}
              {source?.source === "Simulator" && (
                <Warn>
                  Simulated data. These values do not represent a connected
                  laser.
                </Warn>
              )}
            </>
          )}
          {idx < 10 && (
            <>
              {idx === 0 && (
                <p>
                  {machineKey(e.machine)} ·{" "}
                  {e.machine.confirmed ? "Confirmed locally" : "Draft profile"}
                </p>
              )}
              {[0, 1, 3].includes(idx) && snap < 0 && recent.length > 0 && (
                <div className="card">
                  <div className="row">
                    <Select
                      label="Session trend"
                      options={[
                        "USB latency",
                        "X position · µm",
                        "Y position · µm",
                        "Status bits",
                      ]}
                      value={metric}
                      onChange={graph}
                    />
                    <strong>
                      {nums.length
                        ? mm(nums.at(-1)!) +
                          (metric === "USB latency" ? " ms" : "")
                        : "Unavailable"}
                    </strong>
                  </div>
                  <svg
                    role="img"
                    aria-label={metric + " over " + nums.length + " readings"}
                    viewBox="0 0 560 95"
                    width="100%"
                    style={{ display: "block", marginTop: 12 }}
                  >
                    <path
                      d="M0 15H560M0 50H560M0 85H560"
                      stroke="var(--line)"
                    />
                    <polyline
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth={2}
                      points={nums
                        .map(
                          (v, i) =>
                            (i * 560) / Math.max(1, nums.length - 1) +
                            "," +
                            (85 - (70 * (v - min)) / (max - min)),
                        )
                        .join(" ")}
                    />
                  </svg>
                  <small>
                    {nums.length
                      ? nums.length + " session samples · newest on the right"
                      : "No samples for this metric"}
                  </small>
                </div>
              )}
              {idx === 1 && (
                <p>
                  {source ? source.source : "No sample"}
                  {source &&
                    source.source !== "Simulator" &&
                    " · 115200 baud · 8N1"}{" "}
                  · {source?.raw.length || 0} transactions in sample ·{" "}
                  {s.errors} errors this session
                </p>
              )}
              {idx === 9 && (
                <>
                  <p>
                    Read-only on unverified hardware. Capture a full snapshot to
                    compare the mapped settings against current readings.
                    Changes are available for the training controller.
                  </p>
                  <div className="row">
                    <Btn
                      cls="outline"
                      disabled={s.mode !== "Simulator"}
                      onClick={() => s.open("Controller settings")}
                    >
                      Edit simulator settings
                    </Btn>
                    <Btn onClick={() => s.open("Change password")}>
                      Change password
                    </Btn>
                  </div>
                </>
              )}
              {unavailable[idx] && <p>{unavailable[idx]}</p>}
              <input
                type="search"
                aria-label="Filter readings"
                placeholder="Filter readings"
                value={q}
                onChange={(ev) => search(ev.target.value)}
              />
              <div>
                {rows.map(([k, v]) => (
                  <div className="kv" key={k}>
                    <span>{k}</span>
                    <strong>
                      {v}
                      {snap >= 0 &&
                      s.last?.source === source?.source &&
                      s.mode !== "Offline" &&
                      Date.now() - (s.last?.ts || 0) <= 4500 &&
                      s.last?.fields[k] !== undefined &&
                      s.last.fields[k] !== v
                        ? " → " + s.last.fields[k]
                        : ""}
                    </strong>
                  </div>
                ))}
                {!rows.length && (
                  <small>No readings available in this sample.</small>
                )}
              </div>
              <p>
                Capture a snapshot for the extended read. An unavailable value
                does not establish a safe operating state.
              </p>
            </>
          )}
          {idx === 10 && <LogViewer />}
          {idx === 11 && (
            <>
              <p>
                Serial frames in hexadecimal, decoded reply, register address
                and round-trip latency.
              </p>
              <pre>
                {source?.raw
                  .map((v) =>
                    [
                      v.register + "   " + v.us + " µs",
                      ...["tx", "rx", "decoded"].map(
                        (k) =>
                          k +
                          "  " +
                          v[k]
                            .map((n) => n.toString(16).padStart(2, "0"))
                            .join(" "),
                      ),
                    ].join("\n"),
                  )
                  .join("\n\n") || "No captured USB frames"}
              </pre>
            </>
          )}
          {idx === 12 && (
            <>
              <p>
                Use the maintenance intervals specified for your machine. Record
                inspections here.
              </p>
              <Text label="Maintenance record" value={note} onChange={set} />
              <Btn
                cls="outline"
                disabled={!note.trim()}
                onClick={async () => {
                  s.maintenance.unshift(
                    new Date().toLocaleDateString() + " • " + note,
                  );
                  await put("maintenance", s.maintenance);
                  set("");
                }}
              >
                Add record
              </Btn>
              <pre>{s.maintenance.join("\n")}</pre>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
export function Guard() {
  const [pass, password] = useState(""),
    [typed, type] = useState(""),
    [step, next] = useState(0),
    [ok, check] = useState(false),
    [sim, change] = useState({ ...s.sim });
  const [physical, checked] = useState(false);
  const action = s.dialog,
    config = action === "Controller settings",
    reset = action === "Change password",
    start = action === "Start job",
    word = config
      ? "WRITE SETTINGS"
      : start
        ? "START ZING"
        : action.toUpperCase();
  async function submit() {
    if (reset || (config && step === 0)) {
      if (!desktop) {
        if (pass !== (await get("test-pass", "4321")))
          throw Error("Incorrect password");
        if (reset) await put("test-pass", typed);
      } else
        await invoke("unlock", {
          password: pass,
          newPassword: reset ? typed : null,
        });
      if (reset) {
        s.close();
        s.notify("Password changed");
        return;
      }
      if (s.mode !== "Simulator")
        throw Error("Only simulator settings are writable");
      await put("configuration-backup", s.sim);
      await s.snapshot();
      next(1);
      check(false);
      return;
    }
    if (!ok || typed !== word) throw Error("Check the confirmation");
    if (config) {
      if (s.mode !== "Simulator") throw Error("Simulator disconnected");
      await put("sim", sim);
      const actual = await get("sim", s.sim);
      if (JSON.stringify(actual) !== JSON.stringify(sim))
        throw Error("Read-back mismatch");
      s.sim = actual;
      s.log("Simulation settings changed and verified", "INFO", "Simulator");
      s.close();
      s.notify("Simulator settings verified");
      return;
    }
    if (!physical) throw Error("Complete the physical checks");
    if (start) return generate(true, typed, physical);
    if (action === "Save RD") {
      await generate(false, typed, physical);
      s.close();
      return;
    }
    await s.panel(action, typed);
    s.close();
  }
  return (
    <Modal
      title={action}
      actions={
        <>
          <Btn onClick={() => s.close()}>Cancel</Btn>
          <Btn
            cls="danger"
            disabled={
              g.busy ||
              (!config && !reset && !physical) ||
              !ok ||
              (!reset && (!config || step === 1) && word !== typed) ||
              (reset && typed.length < 4)
            }
            onClick={submit}
          >
            {reset
              ? "Change password"
              : config
                ? step
                  ? "Write simulator settings"
                  : "Back up and review"
                : action}
          </Btn>
        </>
      }
    >
      {!reset && (
        <>
          <Sign />
          <Warn>
            {action === "Save RD"
              ? "RD files can run independently of DarkBurn. Verify the output before operating the machine."
              : config
                ? "Laser radiation hazard. Persistent changes affect future jobs. This training workflow changes only the simulator."
                : "Laser radiation and fire hazard. Confirm the material, job, origin, guards, cooling and extraction. Remain at the cutter throughout operation."}
          </Warn>
        </>
      )}
      {(reset || (config && !step)) && (
        <Text
          type="password"
          label="Configuration password"
          value={pass}
          onChange={password}
        />
      )}
      {config &&
        !step &&
        Object.keys(sim).map((k) => (
          <Num
            key={k}
            label={k}
            value={sim[k]}
            min={1}
            onChange={(v) => change({ ...sim, [k]: v })}
          />
        ))}
      {!!step && (
        <>
          <strong>Backup saved. Review every change.</strong>
          {Object.keys(sim).map((k) => (
            <div className="kv" key={k}>
              {k}
              <strong>
                {s.sim[k]} → {sim[k]}
              </strong>
            </div>
          ))}
        </>
      )}
      {!config && !reset && <Checklist onValid={checked} />}
      <CheckBox
        value={ok}
        label={
          reset
            ? "Replace the current local password"
            : config
              ? step
                ? "I confirm the displayed changes"
                : "I understand the risks"
              : "I have checked the physical machine and will supervise it"
        }
        onChange={check}
      />
      {(!config || !!step) && (
        <Text
          label={reset ? "New password" : "Type " + word + " to confirm"}
          type={reset ? "password" : "text"}
          value={typed}
          onChange={type}
        />
      )}
    </Modal>
  );
}

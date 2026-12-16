import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Download, Pause, Play, Trash2 } from "lucide-react";
import { Btn, Warn } from "./ui";
import { desktop, output } from "./model";

export type UsbPort = {
  path: string;
  product?: string;
  vendor?: string;
  serial?: string;
  driver?: string;
  access?: boolean;
  source?: string;
};
type Counter = {
  port: string;
  connects: number;
  addressFailures: number | null;
  enumerationFailures: number | null;
  overCurrent: number | null;
};
export type UsbInventory = {
  platform: string;
  ports: UsbPort[];
  devices: {
    id: string;
    vendor: string;
    name: string;
    driver?: string;
    speed?: string;
    address: number;
    bus: string;
  }[];
  hubs: number;
  counters: Counter[];
  error: string | null;
  warnings: string[];
};
type Event = {
  ts: number;
  level: string;
  stage: string;
  message: string;
  data: {
    phase?: string;
    attempt?: number;
    us?: number;
    tx?: number[];
    rx?: number[];
    decoded?: number[];
    port?: string;
    timeoutMs?: number;
    fault?: string;
  };
};
type Trace = {
  platform: string;
  arch: string;
  version: string;
  events: Event[];
  monitor: Event[];
  inventory: UsbInventory | null;
  ok: number;
  failed: number;
  retries: number;
};
const readTrace = (clear = false) => invoke<Trace>("usb_trace", { clear });
export function UsbStatus({
  scan,
  baseline,
}: {
  scan: UsbInventory;
  baseline?: UsbInventory | null;
}) {
  const active = scan.counters.filter(
    (c) =>
      c.connects || c.addressFailures || c.enumerationFailures || c.overCurrent,
  );
  const changed = active.find((c) => {
    const before = baseline?.counters.find((b) => b.port === c.port);
    return (
      before &&
      ((c.addressFailures ?? 0) > (before.addressFailures ?? 0) ||
        (c.enumerationFailures ?? 0) > (before.enumerationFailures ?? 0))
    );
  });
  const problems = active.filter(
    (c) => c.addressFailures || c.enumerationFailures,
  );
  return (
    <>
      {scan.warnings.map((w) => (
        <Warn key={w}>{w}</Warn>
      ))}
      {changed ? (
        <Warn>
          New USB address or enumeration failure on {changed.port}. The host
          could not finish USB setup. Serial retries cannot reach that device
          yet.
        </Warn>
      ) : (
        problems.length > 0 &&
        !scan.ports.length && (
          <small>
            macOS has recorded USB setup failures. Open host counters below and
            watch for changes when reconnecting.
          </small>
        )
      )}
      {!!active.length && (
        <details>
          <summary>
            USB host counters · {active.length} ports with activity
          </summary>
          <p>
            Historical counts for all devices on this Mac. A reconnect can
            affect more than one counter.
          </p>
          {active.map((c) => (
            <div className="usb-host" key={c.port}>
              <b>{c.port}</b>
              <small>
                {c.connects} connects · {c.addressFailures ?? "—"} address
                failures · {c.enumerationFailures ?? "—"} enumeration failures ·{" "}
                {c.overCurrent ?? "—"} overcurrent events
              </small>
            </div>
          ))}
        </details>
      )}
      {!scan.ports.length && (
        <small>
          {scan.platform === "windows"
            ? "Look for a matching device under Ports (COM & LPT) or Other devices in Device Manager. A USB bridge needs a working COM driver."
            : scan.platform === "linux"
              ? "Check for a new ttyUSB or ttyACM device in /dev. A USB entry without a tty may be missing its kernel driver."
              : scan.platform === "macos"
                ? "Compare System Information → USB with the callout ports below. Check whether macOS is waiting for accessory approval."
                : ""}
        </small>
      )}
    </>
  );
}
export function ProbeProgress({ since }: { since: number }) {
  const [line, set] = useState("Checking port identity…");
  useEffect(() => {
    let ended = false,
      timer = 0;
    async function tick() {
      try {
        const event = (await readTrace()).events.findLast(
          (e) => e.ts >= since && e.stage !== "Scan",
        );
        if (!ended && event) set(event.message);
      } catch {
        if (!ended) set("Progress unavailable");
      }
      if (!ended) timer = window.setTimeout(tick, 250);
    }
    void tick();
    return () => {
      ended = true;
      clearTimeout(timer);
    };
  }, [since]);
  return <small role="status">{line}</small>;
}

const hex = (a?: number[]) =>
  a?.map((n) => n.toString(16).toUpperCase().padStart(2, "0")).join(" ") || "—";
function Detail({ event: e }: { event: Event }) {
  const d = e.data;
  const time = new Date(e.ts);
  return (
    <details className="usb-event" data-level={e.level}>
      <summary>
        <time>
          {time.toLocaleTimeString([], {
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })}
          .{String(time.getMilliseconds()).padStart(3, "0")}
        </time>
        <b>{e.level === "ok" ? e.stage : e.level}</b>
        <span>{e.message}</span>
        {d.us !== undefined && <small>{(d.us / 1000).toFixed(1)} ms</small>}
      </summary>
      <pre>
        {d.tx
          ? [
              [
                d.port,
                "Attempt " + d.attempt,
                d.timeoutMs + " ms timeout",
                d.fault,
              ]
                .filter(Boolean)
                .join(" · "),
              "TX request  " + hex(d.tx),
              "RX received " + hex(d.rx),
              "Decoded     " + hex(d.decoded),
            ].join("\n")
          : JSON.stringify(d, null, 2)}
      </pre>
    </details>
  );
}

export function UsbDiagnostics() {
  const [trace, setTrace] = useState<Trace>();
  const [paused, pause] = useState(false),
    [filter, show] = useState("Connection"),
    [failure, fail] = useState("");
  const [baseline, setBaseline] = useState<UsbInventory | null>(null);
  const [generation, refresh] = useState(0);
  useEffect(() => {
    if (paused || !desktop) return;
    let closed = false,
      timer = 0;
    async function update() {
      try {
        const current = await invoke<UsbInventory>("usb_inventory");
        const snapshot = await readTrace();
        if (closed) return;
        setBaseline((old) => old ?? current);
        setTrace(snapshot);
        fail("");
      } catch (err) {
        if (!closed) fail(String(err));
      }
      if (!closed) timer = window.setTimeout(update, 1800);
    }
    void update();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [paused, generation]);
  if (!desktop) return <Warn>USB diagnostics require the desktop app.</Warn>;
  const scan = trace?.inventory;
  const events = trace
    ? (filter === "Monitoring"
        ? trace.monitor
        : filter === "Problems"
          ? trace.events.filter((e) =>
              ["error", "retry", "warning"].includes(e.level),
            )
          : filter === "USB changes"
            ? trace.events.filter((e) => e.stage === "Scan")
            : trace.events
      )
        .slice()
        .reverse()
    : [];
  return (
    <section className="stack card usb-debug">
      <div className="row">
        <strong>Connection trace</strong>
        <small>
          {trace &&
            [trace.platform, trace.arch, "v" + trace.version].join(" · ")}
        </small>
        <div className="spacer" />
        <Btn icon={paused ? Play : Pause} onClick={() => pause(!paused)}>
          {paused ? "Resume view" : "Freeze view"}
        </Btn>
      </div>
      {failure && <Warn>{failure}</Warn>}
      {trace && (
        <div className="usb-counts">
          {[
            [scan?.devices.length, "USB devices"],
            [scan?.ports.length, "Serial ports"],
            [trace.ok, "Reads OK"],
            [trace.failed, "Read errors"],
            [trace.retries, "Retries"],
          ].map(([v, k]) => (
            <div key={k}>
              <strong>{v ?? "—"}</strong>
              <small>{k}</small>
            </div>
          ))}
        </div>
      )}
      {scan && (
        <div className="usb-details">
          {scan.error && <Warn>{scan.error}</Warn>}
          <UsbStatus scan={scan} baseline={baseline} />
          <details>
            <summary>Device descriptors, interfaces and serial drivers</summary>
            <pre>{JSON.stringify(scan, null, 2)}</pre>
          </details>
        </div>
      )}
      <div className="row">
        <select
          aria-label="Trace filter"
          value={filter}
          onChange={(e) => show(e.target.value)}
        >
          {["Connection", "Problems", "USB changes", "Monitoring"].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <div className="spacer" />
        <Btn
          icon={Download}
          disabled={!trace}
          onClick={() =>
            output("DarkBurn-USB.json", JSON.stringify(trace, null, 2))
          }
        >
          Save USB log
        </Btn>
        <Btn
          title="Clear connection history"
          icon={Trash2}
          onClick={async () => {
            pause(true);
            const cleared = await readTrace(true);
            setTrace(cleared);
            setBaseline(cleared.inventory);
            refresh((x) => x + 1);
            pause(false);
          }}
        />
      </div>
      <small>
        Newest first · 256 connection events and 256 monitoring reads in memory.
        The saved log includes both, USB identifiers and raw replies.
      </small>
      <div className="usb-events">
        {events.map((e, i) => (
          <Detail
            key={[e.ts, e.message, events.length - i].join("-")}
            event={e}
          />
        ))}
        {!events.length && (
          <p>{trace ? "No events in this view." : "Reading USB inventory…"}</p>
        )}
      </div>
    </section>
  );
}

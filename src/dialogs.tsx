import { Updates, UpdatePrompt } from "./Updates";
import { UPDATE_DIALOG } from "./updatePolicy";
import { safety as g, footprint } from "./protection";
import { SafetyPanel, Frame } from "./SafetyPanel";
import { useState, useRef, useEffect, useMemo } from "react";
import paper from "paper";
import {
  Play,
  Pause,
  RotateCcw,
  Save,
  Download,
  ChevronUp,
  ChevronDown,
  Trash2,
  Printer,
  Plus,
  FolderOpen,
  Send,
  Box,
  Mountain,
  Settings,
  KeyRound,
  Puzzle,
  IdCard,
  Search,
  CornerDownLeft,
  Check,
} from "lucide-react";
import { e, studio as s, run, Entry } from "./state";
import { plan, drawJob } from "./job";
import { act, commands, importFile, openDoc, shortcut, category } from "./main";
import { fonts } from "./editor";
import { editImage, exportFile } from "./io";
import { Btn, Text, Select, Num, Modal, Warn, CheckBox } from "./ui";
import { output, mm, time, pack, put, machineKey } from "./model";
import { Setup, Diagnostics, Guard } from "./machine";
import { Materials, Operation, Calibration } from "./materials";
function Preview() {
  const [f, fraction] = useState(1),
    [playing, play] = useState(false),
    [finish, render] = useState(false),
    [travel, show] = useState(false),
    [rate, speed] = useState("10"),
    canvas = useRef<HTMLCanvasElement>(null);
  const result = useMemo(() => {
    try {
      return plan(e);
    } catch (err) {
      return String(err);
    }
  }, []);
  useEffect(() => {
    if (canvas.current && typeof result !== "string")
      drawJob(canvas.current, result, e, f, travel, finish);
  }, [f, finish, travel]);
  useEffect(() => {
    if (playing && typeof result !== "string") {
      const duration = result.duration;
      let frame = 0,
        start = performance.now(),
        base = f === 1 ? 0 : f;
      function tick() {
        const v = Math.min(
          1,
          base +
            ((performance.now() - start) * Number(rate)) /
              1000 /
              Math.max(0.1, duration),
        );
        fraction(v);
        if (v < 1) frame = requestAnimationFrame(tick);
        else play(false);
      }
      frame = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    }
  }, [playing, rate]);
  if (typeof result === "string")
    return (
      <Modal title="Preview">
        <Warn>{result}</Warn>
      </Modal>
    );
  const j = {
    ...result,
    errors: [...result.errors, ...g.issues(result, e.machine)],
  };
  const needFrame =
    g.mode === "All checks" &&
    (g.framed !== footprint(j, e.machine) || g.until < Date.now());
  if (s.dialog === "Print job sheet")
    return (
      <Modal
        title="Job sheet"
        actions={
          <Btn icon={Printer} onClick={() => window.print()}>
            Print
          </Btn>
        }
      >
        <div className="paper">
          <h2>{e.title}</h2>
          <p>{machineKey(e.machine)}</p>
          <p>
            {e.mat.name} · {e.mat.thickness} mm
          </p>
          <canvas
            style={{ width: "100%" }}
            width={900}
            height={(900 * e.machine.h) / e.machine.w}
            ref={canvas}
          />
          {e.ops.map((o) => (
            <p key={o.id}>
              {o.name} · {o.speed} mm/s · {o.min}–{o.power}% · {o.passes} passes
            </p>
          ))}
          <p>
            Estimated time {time(j.duration)} · Stock £{j.cost.toFixed(2)}
          </p>
          <p>{j.errors.join(" • ")}</p>
        </div>
      </Modal>
    );
  return (
    <Modal
      wide
      title={"Preview · " + e.title}
      actions={
        <>
          <Btn
            icon={Plus}
            onClick={async () => {
              await s.record("Queue", j.duration);
              s.notify("Added to queue");
            }}
          >
            Queue
          </Btn>
          <Btn onClick={() => s.open("Frame")}>Frame</Btn>
          <Btn onClick={() => s.open("Safety")}>Safety</Btn>
          <Btn onClick={() => s.open("Machine setup")}>Machine setup</Btn>
          <div className="spacer" />
          <Btn
            icon={Save}
            cls="outline"
            disabled={!!j.errors.length}
            onClick={() => s.open("Save RD")}
          >
            Save RD file
          </Btn>
          <Btn
            icon={Send}
            cls="primary"
            disabled={!!j.errors.length || s.mode !== "USB" || needFrame}
            onClick={() => s.open("Start job")}
          >
            Send & start
          </Btn>
        </>
      }
    >
      <div className="preview">
        <div>
          <canvas
            width={1400}
            height={Math.min(2800, (1400 * e.machine.h) / e.machine.w)}
            ref={canvas}
          />
          <input
            type="range"
            aria-label="Path progress"
            value={f}
            min={0}
            max={1}
            step={0.001}
            onChange={(ev) => {
              play(false);
              fraction(+ev.target.value);
            }}
          />
          <div className="row">
            <Btn
              cls="outline"
              icon={playing ? Pause : Play}
              onClick={() => play(!playing)}
            >
              {playing ? "Pause" : "Play"}
            </Btn>
            <Btn
              icon={RotateCcw}
              title="Reset"
              onClick={() => {
                play(false);
                fraction(0);
              }}
            />
            <select
              aria-label="Playback speed"
              style={{ width: 80 }}
              value={rate}
              onChange={(ev) => speed(ev.target.value)}
            >
              {["1", "5", "10", "50", "100", "500"].map((x) => (
                <option key={x} value={x}>
                  {x}×
                </option>
              ))}
            </select>
            <div className="spacer" />
            {Math.round(f * 100)}% of path
          </div>
          <hr />
          <div className="row">
            <CheckBox label="Show travel" value={travel} onChange={show} />
            <CheckBox
              label="Wood appearance"
              value={finish}
              onChange={render}
            />
          </div>
        </div>
        <div className="stack">
          <h3>Job summary</h3>
          <div>
            {[
              [
                "Size",
                j.b ? mm(j.b.width) + " × " + mm(j.b.height) + " mm" : "Empty",
              ],
              ["Estimated time", time(j.duration)],
              ["Output path", mm(j.length / 1000) + " m"],
              ["Travel", mm(j.travel / 1000) + " m"],
              ["Stock estimate", "£" + j.cost.toFixed(2)],
              ["Origin", e.machine.origin],
            ].map(([k, v]) => (
              <div className="kv" key={k}>
                {k}
                <strong>{v}</strong>
              </div>
            ))}
          </div>
          <small>
            {j.approx
              ? "Uses illustrative speeds for unconfigured layers. "
              : ""}
            Estimate excludes acceleration and controller delays.
          </small>
          <div>
            {e.ops.map((o) => (
              <div key={o.id} className="kv">
                <span>
                  <b className="chip" style={{ background: o.color }} />{" "}
                  {o.name}
                </span>
                {j.tracks.filter((t) => t.op === o).length} paths
              </div>
            ))}
          </div>
          {j.errors.length > 0 ? (
            <Warn>
              <strong>Output blocked</strong>
              {j.errors.map((t) => (
                <div key={t}>{t}</div>
              ))}
            </Warn>
          ) : (
            <Warn>
              Experimental Ruida output. Verify geometry and settings
              independently before machine use. Sending starts motion.
            </Warn>
          )}
          {needFrame && (
            <p>Frame the job on the machine within five minutes of starting.</p>
          )}
          {j.warnings.map((t) => (
            <p key={t}>{t}</p>
          ))}
        </div>
      </div>
    </Modal>
  );
}
function Queue() {
  const [tab, go] = useState("Queue"),
    list = s.entries.filter((i) =>
      tab === "Queue" ? i.kind === "Queue" : i.kind !== "Queue",
    );
  const move = async (item: Entry, d: number) => {
    const old = s.entries.indexOf(item),
      at = s.entries.indexOf(list[list.indexOf(item) + d]);
    s.entries.splice(old, 1);
    if (d) s.entries.splice(at, 0, item);
    await put("entries", s.entries);
    s.refresh();
  };
  return (
    <Modal
      wide
      title="Projects & queue"
      actions={
        <>
          <Btn icon={Save} onClick={() => s.record("Revision")}>
            Save revision
          </Btn>
          <Btn
            cls="primary"
            icon={Plus}
            onClick={() => s.record("Queue", plan(e).duration)}
          >
            Queue current project
          </Btn>
        </>
      }
    >
      <div className="switch">
        {["Queue", "Revisions & recovery"].map((t) => (
          <Btn key={t} active={t === tab} onClick={() => go(t)}>
            {t}
          </Btn>
        ))}
      </div>
      {!list.length && (
        <p>
          Nothing here yet. Saved jobs stay on this computer and never start
          automatically.
        </p>
      )}
      {list.map((item, j) => (
        <div className="row card" key={item.id}>
          <img className="jobimg" src={item.doc.preview} />
          <div className="grow">
            <strong>{item.doc.title}</strong>
            <p>
              {item.doc.material.name} · {item.doc.material.thickness} mm
              {item.seconds ? " · ~" + time(item.seconds) : ""}
            </p>
            <small>
              {item.kind} · {item.date}
            </small>
          </div>
          <Btn
            title="Move earlier"
            icon={ChevronUp}
            disabled={!j}
            onClick={() => move(item, -1)}
          />
          <Btn
            title="Move later"
            icon={ChevronDown}
            disabled={j === list.length - 1}
            onClick={() => move(item, 1)}
          />
          <Btn
            icon={FolderOpen}
            onClick={() => openDoc(structuredClone(item.doc))}
          >
            Open
          </Btn>
          <Btn
            icon={Download}
            title="Save a copy"
            onClick={() => output(item.doc.title + ".darkburn", pack(item.doc))}
          />
          <Btn
            icon={Trash2}
            title="Remove from list"
            onClick={() => move(item, 0)}
          />
        </div>
      ))}
    </Modal>
  );
}
function TypeTool() {
  const item = s.arg instanceof paper.Item ? s.arg : null,
    old = item?.data.text;
  const [v, set] = useState(
      old || { value: "Your text", height: 16, spacing: 0, face: "Roboto" },
    ),
    [follow, curve] = useState(false);
  return (
    <Modal
      title="Text"
      actions={
        <Btn
          cls="primary"
          onClick={() => {
            const op = item?.data.op || e.active,
              group = e.text(
                v.value,
                v.face,
                v.height,
                item?.position || s.arg,
                v.spacing,
                follow,
              );
            e.style(
              group,
              e.ops.find((o) => o.id === op),
            );
            item?.remove();
            e.use("Select");
            e.select([group]);
            e.commit();
            s.close();
          }}
        >
          Apply text
        </Btn>
      }
    >
      <Text
        label="Text"
        value={v.value}
        autoFocus
        onChange={(value) => set({ ...v, value })}
      />
      <Select
        label="Font"
        value={v.face}
        options={Object.keys(fonts)}
        onChange={(face) => set({ ...v, face })}
      />
      <div className="pair">
        <Num
          label="Cap height"
          value={v.height}
          unit="mm"
          min={0.1}
          onChange={(height) => set({ ...v, height })}
        />
        <Num
          label="Letter spacing"
          value={v.spacing}
          unit="mm"
          onChange={(spacing) => set({ ...v, spacing })}
        />
      </div>
      {fonts[v.face] && (
        <svg viewBox="0 0 400 64" style={{ width: "100%" }}>
          <path
            fill="var(--strong)"
            stroke="none"
            d={fonts[v.face].getPath(v.value, 8, 47, 32).toPathData(2)}
          />
        </svg>
      )}
      {e.sel[0] instanceof paper.Path && (
        <CheckBox
          label="Follow selected path"
          value={follow}
          onChange={curve}
        />
      )}
      <p>
        Import a local TTF, OTF or WOFF to add a font. Outlines are embedded in
        the project.
      </p>
    </Modal>
  );
}
function Templates() {
  const [t, choose] = useState("Keyring"),
    [dims, set] = useState([64, 24, 50, 3]);
  const all = [
    "Keyring",
    "Nameplate",
    "Gear",
    "Puzzle",
    "Finger joint box",
    "North Ridge",
  ];
  return (
    <Modal
      wide
      title="Templates"
      actions={
        <Btn
          cls="primary"
          onClick={() => {
            if (e.ops.length < 3)
              throw Error(
                "Start a new project with the standard three operations",
              );
            e.template(t, ...dims);
            s.close();
          }}
        >
          Insert template
        </Btn>
      }
    >
      <div className="tiles">
        {all.map((a, i) => (
          <Btn
            key={a}
            icon={[KeyRound, IdCard, Settings, Puzzle, Box, Mountain][i]}
            active={a === t}
            onClick={() => {
              choose(a);
              set(
                [[64, 24], [120, 42], [80, 16], [120, 90], [90, 70, 45, 3], []][
                  i
                ],
              );
            }}
          >
            {a}
          </Btn>
        ))}
      </div>
      <div className="pair">
        {dims.slice(0, t === "Finger joint box" ? 4 : 2).map((v, i) => (
          <Num
            key={i}
            label={
              (t === "Gear"
                ? ["Diameter", "Teeth"]
                : ["Width", "Height", "Depth", "Thickness"])[i]
            }
            value={v}
            unit={i === 1 && t === "Gear" ? "" : "mm"}
            min={1}
            max={2000}
            onChange={(u) => set(dims.map((n, j) => (j === i ? u : n)))}
          />
        ))}
      </div>
      <p>
        Inserted as editable paths at the centre of the bed. Check fit,
        clearances and kerf before output.
      </p>
    </Modal>
  );
}
function CommandSearch() {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const results = useRef<HTMLDivElement>(null);
  const term = query.toLowerCase().trim();
  const matches = commands
    .filter((name) =>
      term
        .split(/\s+/)
        .every((word) =>
          (name + " " + category(name)).toLowerCase().includes(word),
        ),
    )
    .sort(
      (a, b) =>
        Number(b.toLowerCase().startsWith(term)) -
        Number(a.toLowerCase().startsWith(term)),
    );
  const choose = (name: string) => {
    s.close();
    return act(name);
  };
  useEffect(() => {
    results.current?.children[cursor]?.scrollIntoView({ block: "nearest" });
  }, [cursor, term]);
  return (
    <Modal title="Command search">
      <div className="filter">
        <Search size={16} />
        <input
          autoFocus
          value={query}
          aria-label="Find a command"
          autoComplete="off"
          role="combobox"
          aria-controls="matches"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-activedescendant={
            matches.length ? "command-" + cursor : undefined
          }
          placeholder="Search tools and commands"
          onChange={(ev) => {
            setQuery(ev.target.value);
            setCursor(0);
          }}
          onKeyDown={(ev) => {
            if (!matches.length || ev.nativeEvent.isComposing) return;
            if (ev.key === "Enter") {
              ev.preventDefault();
              run(() => choose(matches[cursor]));
            }
            if (["ArrowUp", "ArrowDown"].includes(ev.key)) {
              ev.preventDefault();
              setCursor(
                (i) =>
                  (i + (ev.key === "ArrowUp" ? -1 : 1) + matches.length) %
                  matches.length,
              );
            }
          }}
        />
      </div>
      <div className="results" role="listbox" id="matches" ref={results}>
        {matches.map((name, i) => (
          <Btn
            key={name}
            id={"command-" + i}
            role="option"
            aria-selected={cursor === i}
            tabIndex={-1}
            cls={cursor === i ? "current" : ""}
            onPointerMove={() => setCursor(i)}
            onClick={() => choose(name)}
          >
            <small>{category(name)}</small>
            {name}
            <div className="spacer" />
            {shortcut(name) && <kbd>{shortcut(name)}</kbd>}
            {cursor === i && <CornerDownLeft size={14} />}
          </Btn>
        ))}
        {!matches.length && (
          <p className="empty">No commands match your search.</p>
        )}
      </div>
      <small>↑ ↓ to navigate · Enter to run · Esc to close</small>
    </Modal>
  );
}
function Misc() {
  const title = s.dialog,
    arg = s.arg,
    [text, set] = useState(""),
    [a, A] = useState(
      title === "Grid & snapping"
        ? e.spacing
        : title === "Image tools"
          ? 128
          : title === "Transform"
            ? 90
            : 1,
    ),
    [b, B] = useState(title === "Grid & snapping" ? e.sides : 2),
    [c, C] = useState(title === "Grid & snapping" ? e.radius : 5),
    [img, choose] = useState("Dither");
  const cancel = () => {
    if (title === "Review import") {
      arg.added.forEach((i) => i.remove());
      e.select([]);
    }
    s.close();
  };
  const apply = async () => {
    switch (title) {
      case "Choose page":
        return importFile(arg, Math.max(1, Math.floor(a)), text === "paths");
      case "New project":
        if (e.items.length) await s.record("Recovery");
        e.reset(text.trim() || "Untitled");
        e.commit();
        e.fit();
        break;
      case "Review import":
        if (a !== 1)
          arg.added.forEach((i) =>
            i.scale(a, new paper.Point(e.machine.w / 2, e.machine.h / 2)),
          );
        e.use("Select");
        e.select(arg.added);
        e.commit();
        break;
      case "Image tools":
        await editImage(e, img, a);
        break;
      case "Transform":
        e.command("Rotate", a);
        break;
      case "Grid & snapping":
        e.spacing = a;
        e.sides = Math.round(b);
        e.radius = c;
        e.paint();
        break;
      default:
        e.command(title, a, b, c);
    }
    s.close();
  };
  if (title === "Export artwork")
    return (
      <Modal title={title}>
        <div className="tiles">
          {["SVG", "PDF", "DXF", "PNG"].map((k) => (
            <Btn
              key={k}
              icon={Download}
              onClick={async () => {
                if (await exportFile(e, k.toLowerCase()))
                  s.log("Exported " + k, "INFO", "Export");
                s.close();
              }}
            >
              {k}
            </Btn>
          ))}
        </div>
        <p>
          DXF exports flattened vector segments only. For a complete editable
          copy use Save project.
        </p>
      </Modal>
    );
  if (title === "Preferences")
    return (
      <Modal title={title}>
        <Select
          label="Appearance"
          value={s.theme}
          options={["dark", "light"]}
          onChange={(v) => {
            s.theme = v;
            s.saveSettings();
          }}
        />
        <div className="row">
          Accent
          {["#ff9359", "#71c9ff", "#8bdeb4", "#ffc953"].map((color) => (
            <Btn
              key={color}
              title={color}
              active={color === s.accent}
              style={{ background: color, width: 32 }}
              onClick={() => {
                s.accent = color;
                s.saveSettings();
              }}
            >
              {color === s.accent && (
                <Check size={17} style={{ color: "#1d2024" }} />
              )}
            </Btn>
          ))}
        </div>
        <Btn cls="outline" onClick={() => s.open("Grid & snapping")}>
          Grid and shape defaults
        </Btn>
        <Btn onClick={() => s.open("Change password")}>
          Configuration password
        </Btn>
        <hr />
        <Updates />
      </Modal>
    );
  if (title === "Command search") return <CommandSearch />;
  if (title === "User guide")
    return (
      <Modal title="DarkBurn guide">
        <input
          placeholder="Search the guide"
          value={text}
          onChange={(ev) => set(ev.target.value)}
        />
        {[
          [
            "Make a keyring",
            "Choose File → New project, then Templates → Keyring. Select the lettering and choose Edit text. Resize it in the inspector. Preview the paths before setting up the machine.",
          ],
          [
            "Draw and edit",
            "Drag to draw. Hold Shift for equal sides. With Select, drag a box around multiple shapes or Shift-click each one. Hold Alt to move without snapping. Double-click a path for nodes. Double-click an edge to insert a node or Alt-click a node to remove it.",
          ],
          [
            "Pen and curved text",
            "Click to place corners or drag for curves. Enter finishes. Select a path, pick Text, click the bed and enable Follow selected path.",
          ],
          [
            "Operations",
            "Choose an operation with artwork selected to reassign it. Engrave fills closed regions. Score follows the line. Cut processes small enclosed shapes first. A hidden layer is excluded from output. A lock protects editing only.",
          ],
          [
            "Materials",
            "Choose a template or duplicate a preset. Record thickness and supplier. Copy project layers to Operations and enter verified settings. The calibration sheet uses your own range. No default speed or power is ready for production.",
          ],
          [
            "Preview and safety",
            "Check the machine origin, material and all paths. Confirm guards, water and extraction. Never leave a running cutter unattended. Use the physical emergency stop in an emergency. A software stop or disconnection is not an emergency stop.",
          ],
          [
            "Moving computers",
            "Save a .darkburn project and carry it to the laser computer. Review the machine profile and material settings after opening. Use Diagnostics → Capture snapshot to save local machine readings.",
          ],
          [
            "Keys",
            "V Select · N Nodes · R Rectangle · L Line · E Ellipse · T Text · P Pen · F Freehand · Space Pan · Tab Focus · Ctrl or Cmd + K Search · Ctrl or Cmd + 0 Fit · Arrow keys move 1 mm, Shift moves 10 mm.",
          ],
        ]
          .filter((row) =>
            row.join(" ").toLowerCase().includes(text.toLowerCase()),
          )
          .map(([t, p]) => (
            <div key={t}>
              <h3>{t}</h3>
              <p>{p}</p>
            </div>
          ))}
        <Btn cls="primary" onClick={() => s.open("Templates")}>
          Open templates
        </Btn>
      </Modal>
    );
  return (
    <Modal
      title={title}
      close={cancel}
      actions={
        <>
          <Btn onClick={cancel}>Cancel</Btn>
          <Btn cls="primary" onClick={apply}>
            {title === "New project"
              ? "Create"
              : title === "Review import"
                ? "Import artwork"
                : "Apply"}
          </Btn>
        </>
      }
    >
      {title === "New project" ? (
        <>
          <Text
            autoFocus
            label="Project name"
            placeholder="Untitled"
            value={text}
            onChange={set}
          />
          <p>The current artwork will be saved under Revisions & recovery.</p>
        </>
      ) : title === "Review import" ? (
        <>
          <h3>{arg.name}</h3>
          <p>
            {arg.added.length} objects · {mm(arg.width * a)} ×{" "}
            {mm(arg.height * a)} mm
          </p>
          {arg.warn.map((w) => (
            <Warn key={w}>{w}</Warn>
          ))}
          <Num label="Scale factor" min={0.001} value={a} onChange={A} />
          <Btn
            cls="outline"
            onClick={() =>
              A(
                0.9 *
                  Math.min(e.machine.w / arg.width, e.machine.h / arg.height),
              )
            }
          >
            Fit to bed
          </Btn>
        </>
      ) : (
        <>
          {title === "Choose page" && (
            <CheckBox
              label="Extract editable paths only (omit text and images)"
              value={text === "paths"}
              onChange={(v) => set(v ? "paths" : "")}
            />
          )}
          {title === "Image tools" && (
            <Select
              label="Image action"
              value={img}
              options={[
                "Dither",
                "Threshold",
                "Invert",
                "Greyscale",
                "Remove white",
                "Trace",
                "Crop",
              ]}
              onChange={(v) => {
                choose(v);
                A(v === "Crop" ? 10 : 128);
              }}
            />
          )}
          <Num
            label={
              (
                {
                  "Image tools":
                    img === "Crop"
                      ? "Crop from each edge (%)"
                      : "Threshold (0–255)",
                  "Choose page": "Page number",
                  Transform: "Rotate by (degrees)",
                  "Grid & snapping": "Grid interval (mm)",
                  "Grid array": "Columns",
                  "Radial array": "Copies",
                  Offset: "Offset (mm)",
                  Nest: "Spacing (mm)",
                } as any
              )[title]
            }
            value={a}
            min={["Offset", "Transform"].includes(title) ? -360 : 0.01}
            max={title === "Image tools" ? 255 : 10000}
            onChange={A}
          />
          {["Grid array", "Radial array", "Grid & snapping"].includes(
            title,
          ) && (
            <Num
              label={
                title === "Grid array"
                  ? "Rows"
                  : title === "Radial array"
                    ? "Radius (mm)"
                    : "Polygon and star sides"
              }
              value={b}
              min={1}
              max={500}
              onChange={B}
            />
          )}
          {["Grid array", "Grid & snapping"].includes(title) && (
            <Num
              label={title === "Grid array" ? "Gap (mm)" : "Corner radius (mm)"}
              value={c}
              min={0}
              onChange={C}
            />
          )}
        </>
      )}
    </Modal>
  );
}
export function Dialogs() {
  switch (s.dialog) {
    case UPDATE_DIALOG:
      return <UpdatePrompt />;
    case "Safety":
      return <SafetyPanel />;
    case "Frame":
      return <Frame />;
    case "Machine setup":
      return <Setup />;
    case "Diagnostics":
      return <Diagnostics />;
    case "Save RD":
    case "Resume":
    case "Start job":
    case "Controller settings":
    case "Change password":
      return <Guard />;
    case "Preview":
    case "Print job sheet":
      return <Preview />;
    case "Materials":
    case "Material Studio":
      return <Materials />;
    case "Operation":
      return <Operation />;
    case "Calibration sheet":
      return <Calibration />;
    case "Projects & queue":
      return <Queue />;
    case "Text":
      return <TypeTool />;
    case "Templates":
      return <Templates />;
    default:
      return <Misc />;
  }
}

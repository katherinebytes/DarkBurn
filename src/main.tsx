import { watchErrors } from "./activity";
import { plan } from "./job";
import { safety as g } from "./protection";
import { QuickSafety, StopAlert } from "./SafetyPanel";
import React, { useEffect, useState, useReducer, useRef } from "react";
import { createRoot } from "react-dom/client";
import paper from "paper";
import {
  FolderOpen,
  Save,
  Plus,
  ChevronDown,
  ChevronRight,
  Undo2,
  Redo2,
  MousePointer2,
  MousePointerClick,
  PenTool,
  Pencil,
  RectangleHorizontal,
  Circle,
  Star,
  Type,
  Minus,
  Hand,
  Scan,
  Grid2x2,
  Magnet,
  ZoomIn,
  ZoomOut,
  Ruler,
  Hexagon,
  Spline,
  SquareRoundCorner,
  Layers,
  Library,
  BookOpen,
  Activity,
  Usb,
  Settings2,
  Eye,
  EyeOff,
  Lock,
  LockOpen,
  Play,
  FilePlus2,
  FileInput,
  Copy,
  Trash2,
  RotateCw,
  FlipHorizontal,
  FlipVertical,
  SlidersHorizontal,
  History,
  Search,
  ChevronUp,
  Check,
  Link,
  Unlink,
  Focus,
  MoreHorizontal,
  Crosshair,
  Shapes,
  PanelRight,
  Square,
  Pause,
  FolderClock,
} from "lucide-react";
import { e, studio as s, changed, run } from "./state";
import { loadFonts, fonts } from "./editor";
import {
  id,
  mm,
  operation,
  Doc,
  put,
  pick,
  pack,
  unpack,
  output,
  machineKey,
} from "./model";
import { artwork, library } from "./io";
import { Btn, Num, Params, Swatch } from "./ui";
import { Dialogs } from "./dialogs";
import "@fontsource-variable/inter/index.css";
import "./style.css";
export async function importFile(
  file?: File | null,
  page = 0,
  vectors = false,
) {
  if (!file) return;
  if (!page)
    s.log("Opening " + file.name, "INFO", "Import", file.size + " bytes");
  if (file.name.toLowerCase().endsWith(".darkburn"))
    return openDoc(unpack(new Uint8Array(await file.arrayBuffer())));
  if (/\.clb$/i.test(file.name)) {
    const list = library(await file.text());
    s.library = [...list, ...s.library];
    await put("library", s.library);
    s.open("Material Studio");
    s.notify(list.length + " presets imported for review");
    return;
  }
  if (/\.dbmat$/i.test(file.name)) {
    const m = JSON.parse(await file.text());
    if (!m.name || !Array.isArray(m.ops)) throw Error("Invalid library preset");
    s.open("Material Studio", { ...m, id: id(), approved: false });
    return;
  }
  if (/\.woff$|\.otf$|\.ttf$/i.test(file.name)) {
    const ft = (await import("opentype.js")).parse(await file.arrayBuffer());
    fonts[file.name] = ft;
    s.notify("Font added for this session");
    return;
  }
  if (!page && /\.(pdf|ai)$/i.test(file.name))
    return s.open("Choose page", file);
  s.notify("Reading " + file.name);
  const review = await artwork(file, e, page || 1, vectors);
  s.message = "";
  s.log(
    review.added.length + " objects ready for review",
    review.warn.length ? "WARN" : "INFO",
    "Import",
    [file.name, ...review.warn].join(" · "),
  );
  e.select(review.added);
  s.open("Review import", { ...review, name: file.name });
}
export async function openDoc(doc: Doc) {
  const diff = machineKey(e.machine) !== machineKey(doc.machine);
  if (e.items.length) await s.record("Recovery");
  const local = s.library.find((m) => m.id === doc.material.id);
  const safe =
    local &&
    local.approved &&
    JSON.stringify(local) === JSON.stringify(doc.material) &&
    local.machine === machineKey(e.machine) &&
    JSON.stringify(local.ops) === JSON.stringify(doc.ops);
  e.load({
    ...doc,
    material: { ...doc.material, approved: !!safe && local.approved && !diff },
  });
  s.close();
  s.log(
    "Opened " + e.title,
    diff || !safe ? "WARN" : "INFO",
    "Project",
    diff ? "Machine profile changed" : !safe ? "Material review required" : "",
  );
  s.notify(
    diff
      ? "Machine profile changed. Check size and material."
      : !safe
        ? "Review material and operations before output"
        : "Project opened",
  );
}
export async function saveDoc() {
  if (await output(e.title + ".darkburn", pack(e.snapshot()))) {
    s.log("Saved " + e.title, "INFO", "Project");
    s.notify("Project saved");
  }
}
const tools: any[] = [
  ["Select", MousePointer2, "V"],
  ["Nodes", MousePointerClick, "N"],
  ["Line", Minus, "L"],
  ["Rectangle", RectangleHorizontal, "R"],
  ["Ellipse", Circle, "E"],
  ["Text", Type, "T"],
  ["Freehand", Pencil, "F"],
  ["Pen", PenTool, "P"],
  ["Round rect", SquareRoundCorner, "U"],
  ["Polygon", Hexagon, "Y"],
  ["Star", Star, "S"],
  ["Arc", Spline, "A"],
  ["Measure", Ruler, "M"],
  ["Pan", Hand, "H"],
];
const menus: Record<string, string[]> = {
  File: [
    "New project",
    "Open project",
    "Import artwork",
    "Save project",
    "Export artwork",
    "Save revision",
    "Print job sheet",
    "Projects & queue",
    "Preferences",
  ],
  Edit: [
    "Undo",
    "Redo",
    "Copy",
    "Paste",
    "Duplicate",
    "Delete",
    "Select all",
    "Group",
    "Ungroup",
    "Front",
    "Back",
    "Outline",
    "Image tools",
  ],
  Arrange: [
    "Centre on bed",
    "Left",
    "Center",
    "Right",
    "Top",
    "Middle",
    "Bottom",
    "Distribute X",
    "Distribute Y",
    "Mirror X",
    "Mirror Y",
    "Transform",
    "Grid array",
    "Radial array",
    "Nest",
  ],
  Path: [
    "Unite",
    "Subtract",
    "Intersect",
    "Exclude",
    "Divide",
    "Offset",
    "Join",
    "Close",
    "Smooth",
    "Simplify",
  ],
  View: [
    "Fit bed",
    "Fit selection",
    "Grid & snapping",
    "Focus mode",
    "Command search",
    "Logs",
    "User guide",
  ],
};
export const commands = [
  ...Object.values(menus).flat(),
  "Templates",
  "Material Studio",
  "Machine setup",
  "Diagnostics",
  "Preview",
  "Calibration sheet",
  "Frame",
  "Safety",
  ...tools.map((t) => t[0]),
];
export function act(name: string) {
  if (name === "Logs") return s.open("Diagnostics", "logs");
  if (tools.some((t) => t[0] === name)) return e.use(name);
  if (name === "New project") return s.open("New project");
  if (name === "Save project") return saveDoc();
  if (name === "Open project" || name === "Import artwork")
    return pick().then((f) => importFile(f));
  if (name === "Fit bed" || name === "Fit selection")
    return e.fit(name === "Fit selection");
  if (name === "Save revision")
    return s.record().then(() => s.notify("Revision saved"));
  if (name === "Focus mode") {
    s.zen = !s.zen;
    s.refresh();
    return;
  }
  if (name === "Print job sheet") return s.open("Print job sheet");
  if (
    [
      "Grid array",
      "Radial array",
      "Offset",
      "Nest",
      "Transform",
      "Grid & snapping",
    ].includes(name)
  )
    return s.open(name);
  if (
    ["Edit", "Arrange", "Path"].some((k) => menus[k].includes(name)) &&
    name !== "Image tools"
  )
    return e.command(name);
  s.open(name);
}
const mod = /Mac/i.test(navigator.platform) ? "⌘" : "Ctrl+";
const keys: Record<string, string> = Object.fromEntries(
  Object.entries({
    "New project": "N",
    "Open project": "O",
    "Save project": "S",
    "Import artwork": "I",
    Undo: "Z",
    Redo: "Shift+Z",
    Duplicate: "D",
    Copy: "C",
    Paste: "V",
    "Select all": "A",
    Group: "G",
    Ungroup: "Shift+G",
    "Fit bed": "0",
    "Command search": "K",
    Logs: "Shift+L",
  }).map(([key, value]) => [key, mod + value]),
);
export function shortcut(name: string) {
  return (
    keys[name] ||
    (name === "Focus mode"
      ? "Tab"
      : name === "Delete"
        ? "Del"
        : tools.find(([tool]) => tool === name)?.[2])
  );
}
export function category(name: string) {
  return (
    Object.keys(menus).find((key) => menus[key].includes(name)) ||
    (tools.some(([tool]) => tool === name) ? "Draw" : "Studio")
  );
}

function MenuBar() {
  const [open, setOpen] = useState("");
  const root = useRef<HTMLElement>(null);
  const names = Object.keys(menus);
  const trigger = (name: string) =>
    root.current?.querySelectorAll<HTMLButtonElement>(".menubox > button")[
      names.indexOf(name)
    ];
  useEffect(() => {
    if (!open) return;
    const outside = (ev: Event) => {
      if (!root.current?.contains(ev.target as Node)) setOpen("");
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "F12") return;
      if (ev.metaKey || ev.ctrlKey || ev.key === "Tab") {
        setOpen("");
        return;
      }
      ev.stopPropagation();
      const items = Array.from(
        root.current?.querySelectorAll<HTMLButtonElement>(".menu button") || [],
      );
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      if (ev.key === "Escape") {
        trigger(open)?.focus();
        setOpen("");
      } else if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
        const next =
          names[
            (names.indexOf(open) +
              (ev.key === "ArrowLeft" ? -1 : 1) +
              names.length) %
              names.length
          ];
        trigger(next)?.focus();
        setOpen(next);
      } else if (["ArrowUp", "ArrowDown", "Home", "End"].includes(ev.key)) {
        const backwards = ev.key === "ArrowUp";
        const ix =
          ev.key === "Home"
            ? 0
            : ev.key === "End" || (backwards && at < 0)
              ? items.length - 1
              : (at + (backwards ? -1 : 1) + items.length) % items.length;
        items[ix]?.focus();
      } else return;
      ev.preventDefault();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);
  useEffect(() => {
    if (s.dialog || g.stopped) setOpen("");
  }, [s.dialog, g.stopped]);
  return (
    <nav ref={root} aria-label="Editor menus" className="menubar">
      {open && (
        <div className="menu-dismiss" onPointerDown={() => setOpen("")} />
      )}
      {Object.entries(menus).map(([key, items]) => (
        <div key={key} className="menubox">
          <Btn
            aria-expanded={open === key}
            onPointerEnter={(ev: React.PointerEvent) => {
              if (open && ev.pointerType === "mouse") setOpen(key);
            }}
            active={open === key}
            onClick={() => setOpen(open === key ? "" : key)}
            onKeyDown={(ev: React.KeyboardEvent) => {
              if (!open && ev.key === "ArrowDown") {
                ev.preventDefault();
                ev.stopPropagation();
                setOpen(key);
                requestAnimationFrame(() =>
                  root.current
                    ?.querySelector<HTMLButtonElement>(".menu button")
                    ?.focus(),
                );
              }
            }}
          >
            {key}
          </Btn>
          {open === key && (
            <div className="menu">
              {items.map((name) => (
                <React.Fragment key={name}>
                  {[
                    "Save project",
                    "Print job sheet",
                    "Preferences",
                    "Copy",
                    "Select all",
                    "Outline",
                    "Distribute X",
                    "Mirror X",
                    "Grid array",
                    "Offset",
                    "Command search",
                  ].includes(name) && <hr />}
                  <Btn
                    onClick={() => {
                      setOpen("");
                      return act(name);
                    }}
                  >
                    {name}
                    {shortcut(name) && <kbd>{shortcut(name)}</kbd>}
                  </Btn>
                </React.Fragment>
              ))}
            </div>
          )}
        </div>
      ))}
    </nav>
  );
}
function Top() {
  const [edit, editing] = useState(false);
  const queue = s.entries.filter((j) => j.kind === "Queue").length;
  return (
    <>
      <div className="top">
        <div className="brand">
          <img alt="" src="/mark.svg" />
          <span>DarkBurn</span>
        </div>
        <MenuBar />
        <div className="doc">
          {edit ? (
            <input
              autoFocus
              aria-label="Project name"
              defaultValue={e.title}
              onFocus={(ev) => ev.currentTarget.select()}
              onBlur={(ev) => {
                const title = ev.target.value.trim() || "Untitled";
                if (title !== e.title) {
                  e.title = title;
                  e.commit();
                }
                editing(false);
              }}
              onKeyDown={(ev) => {
                if (ev.nativeEvent.isComposing) return;
                if (ev.key === "Escape") ev.currentTarget.value = e.title;
                if (["Escape", "Enter"].includes(ev.key))
                  ev.currentTarget.blur();
              }}
            />
          ) : (
            <Btn title="Rename project" onClick={() => editing(true)}>
              <span className="truncate">{e.title}</span>
              <Pencil size={13} />
            </Btn>
          )}
        </div>
        <div
          className="switch complexity"
          role="group"
          aria-label="Workspace complexity"
        >
          {["Simple", "Advanced"].map((n, i) => (
            <Btn
              key={n}
              active={s.advanced === !!i}
              onClick={() => {
                if (
                  !i &&
                  ["Pen", "Round rect", "Polygon", "Star", "Arc"].includes(
                    e.tool,
                  )
                )
                  e.use("Select");
                s.advanced = !!i;
                s.saveSettings();
              }}
            >
              {n}
            </Btn>
          ))}
        </div>
        <Btn
          icon={Activity}
          title="Diagnostics"
          onClick={() => s.open("Diagnostics")}
        >
          <span>Diagnostics</span>
        </Btn>
        <Btn
          icon={Settings2}
          title="Preferences"
          cls={s.release ? "update-ready" : ""}
          aria-label={
            s.release
              ? "Preferences · DarkBurn " + s.release + " available"
              : "Preferences"
          }
          onClick={() => s.open("Preferences")}
        />
      </div>
      <div
        className="bar"
        role="group"
        aria-label="Project and canvas controls"
      >
        <Btn
          icon={FilePlus2}
          title="New project"
          onClick={() => act("New project")}
        />
        <Btn
          icon={FolderOpen}
          title="Open project"
          onClick={() => act("Open project")}
        />
        <Btn icon={Save} title="Save project" onClick={saveDoc} />
        <i />
        <Btn
          icon={Undo2}
          title="Undo"
          disabled={e.history.length < 2}
          onClick={() => e.undo()}
        />
        <Btn
          icon={Redo2}
          title="Redo"
          disabled={!e.future.length}
          onClick={() => e.undo(true)}
        />
        <i />
        <Btn
          cls="import"
          icon={FileInput}
          onClick={() => act("Import artwork")}
        >
          Import
        </Btn>
        <Btn
          icon={Shapes}
          title="Templates"
          onClick={() => s.open("Templates")}
        >
          <span>Templates</span>
        </Btn>
        <Btn
          icon={Library}
          title="Materials"
          onClick={() => s.open("Material Studio")}
        >
          <span>Materials</span>
        </Btn>
        <Btn
          icon={FolderClock}
          title="Projects & queue"
          onClick={() => s.open("Projects & queue")}
        >
          <span>Queue</span>
          {queue > 0 && <small className="count">{queue}</small>}
        </Btn>
        <div className="spacer" />
        <Btn
          cls="find"
          title="Command search"
          icon={Search}
          onClick={() => s.open("Command search")}
        >
          <span>Find command</span>
          <kbd>{shortcut("Command search")}</kbd>
        </Btn>
        <i />
        <Btn
          icon={Grid2x2}
          active={e.grid}
          title="Grid"
          onClick={() => {
            e.grid = !e.grid;
            e.paint();
            s.refresh();
          }}
        />
        <Btn
          icon={Magnet}
          active={e.snap}
          title="Snap to guides and grid"
          onClick={() => {
            e.snap = !e.snap;
            s.refresh();
          }}
        />
        <Btn
          icon={ChevronDown}
          cls="compact"
          title="Grid & snapping"
          onClick={() => s.open("Grid & snapping")}
        />
        <i />
        <Btn icon={ZoomOut} title="Zoom out" onClick={() => e.zoom(0.8)} />
        <Btn cls="zoom" title="Fit bed" onClick={() => e.fit()}>
          {e.layer ? Math.round((e.z / e.fitZoom) * 100) : 100}%
        </Btn>
        <Btn icon={ZoomIn} title="Zoom in" onClick={() => e.zoom(1.25)} />
        <Btn
          icon={Focus}
          title="Fit selection"
          disabled={!e.sel.length}
          onClick={() => e.fit(true)}
        />
        <Btn
          icon={PanelRight}
          title="Focus mode"
          onClick={() => act("Focus mode")}
        />
      </div>
    </>
  );
}

function Tools() {
  const [hint, show] = useState<{
    tool: string;
    key: string;
    y: number;
  } | null>(null);
  const tip = (button: HTMLElement, tool: string, key: string) => {
    const box = button.getBoundingClientRect();
    show({ tool, key, y: box.top + box.height / 2 });
  };
  useEffect(() => show(null), [s.advanced, s.dialog]);
  return (
    <aside
      aria-label="Drawing tools"
      className="tools"
      onScroll={() => show(null)}
    >
      {hint && s.advanced && (
        <span className="tool-hint" style={{ top: hint.y }} aria-hidden="true">
          {hint.tool}
          <kbd>{hint.key}</kbd>
        </span>
      )}
      {tools
        .filter((_, i) => s.advanced || ![7, 8, 9, 10, 11].includes(i))
        .map(([tool, Icon, key], j) => (
          <React.Fragment key={tool}>
            {[2, 6, s.advanced ? 12 : 7].includes(j) && <hr />}
            <Btn
              aria-label={tool + "  (" + key + ")"}
              title={s.advanced ? undefined : tool + "  (" + key + ")"}
              onPointerEnter={(ev: React.PointerEvent<HTMLButtonElement>) => {
                if (s.advanced) tip(ev.currentTarget, tool, key);
              }}
              onPointerLeave={() => show(null)}
              onFocus={(ev: React.FocusEvent<HTMLButtonElement>) => {
                if (s.advanced && ev.currentTarget.matches(":focus-visible"))
                  tip(ev.currentTarget, tool, key);
              }}
              onBlur={() => show(null)}
              active={tool === e.tool}
              onClick={(ev: React.MouseEvent) => {
                show(null);
                e.use(tool);
                if (ev.detail) e.canvas.focus({ preventScroll: true });
              }}
            >
              <Icon size={19} />
              {!s.advanced && <small>{tool}</small>}
            </Btn>
          </React.Fragment>
        ))}
    </aside>
  );
}
function Dimensions() {
  const [lock, set] = useState(true),
    b = e.box;
  if (!b) return null;
  return (
    <section className="dimensions">
      <h3>
        {e.sel.length} selected <div className="spacer" />
        <Btn
          icon={lock ? Link : Unlink}
          title={lock ? "Unlock aspect ratio" : "Lock aspect ratio"}
          active={lock}
          onClick={() => set(!lock)}
        />
        <Btn
          icon={Copy}
          title="Duplicate"
          onClick={() => e.command("Duplicate")}
        />
        <Btn icon={Trash2} title="Delete" onClick={() => e.command("Delete")} />
      </h3>
      <div className="pair">
        {["X", "Y", "W", "H"].map((n, j) => (
          <Num
            key={n}
            label={n}
            value={[b.x, b.y, b.width, b.height][j]}
            unit="mm"
            min={j >= 2 ? 0.001 : undefined}
            disabled={j === 2 ? !b.width : j === 3 ? !b.height : false}
            onChange={(v) => e.command(n, v, +lock)}
          />
        ))}
      </div>
      <div className="row">
        <Btn
          title="Rotate 90°"
          icon={RotateCw}
          onClick={() => e.command("Rotate", 90)}
        />
        <Btn
          title="Mirror X"
          icon={FlipHorizontal}
          onClick={() => e.command("Mirror X")}
        />
        <Btn
          title="Mirror Y"
          icon={FlipVertical}
          onClick={() => e.command("Mirror Y")}
        />
        <Btn
          icon={Crosshair}
          title="Centre on bed"
          onClick={() => e.command("Centre on bed")}
        />
        <Btn
          icon={MoreHorizontal}
          title="Transform"
          onClick={() => s.open("Transform")}
        />
      </div>
      {e.sel[0] instanceof paper.Raster && (
        <Btn cls="outline fill" onClick={() => s.open("Image tools")}>
          Image tools
        </Btn>
      )}
      {e.sel[0].data.text && (
        <Btn cls="outline fill" onClick={() => s.open("Text", e.sel[0])}>
          Edit text
        </Btn>
      )}
    </section>
  );
}
function ObjectList({ edit }: { edit: () => void }) {
  const [query, search] = useState("");
  const [offset, scroll] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const selection = new Set(e.sel);
  const names = new Map(e.ops.map((o) => [o.id, o]));
  const label = (i: paper.Item) =>
    i.data.text?.value || i.name || i.className + " " + (i.index + 1);
  const term = query.trim().toLowerCase();
  const items = e.items
    .slice()
    .reverse()
    .filter(
      (i) =>
        !term ||
        (label(i) + " " + names.get(i.data.op)?.name)
          .toLowerCase()
          .includes(term),
    );
  // Keep object-heavy imports usable. Only instantiate the visible rows and a small buffer.
  const row = 36;
  const start = Math.max(0, Math.floor(offset / row) - 5);
  const end = start + Math.ceil(window.innerHeight / row) + 10;
  return (
    <section className="object-list">
      <div className="filter">
        <Search size={15} />
        <input
          type="search"
          aria-label="Find objects"
          placeholder="Find object or operation"
          value={query}
          onChange={(ev) => {
            search(ev.target.value);
            if (list.current) list.current.scrollTop = 0;
          }}
        />
      </div>
      <div
        className="object-results"
        ref={list}
        onScroll={(ev) => scroll(ev.currentTarget.scrollTop)}
      >
        {!items.length && (
          <p className="empty">
            {term
              ? "No matching objects."
              : "Draw a shape or import artwork to get started."}
          </p>
        )}
        <div style={{ height: items.length * row, position: "relative" }}>
          {items.slice(start, end).map((item, index) => {
            const op = names.get(item.data.op);
            const add = (ev: React.MouseEvent) => {
              const multiple = ev.shiftKey || ev.metaKey || ev.ctrlKey;
              e.select(
                !multiple
                  ? [item]
                  : selection.has(item)
                    ? e.sel.filter((i) => i !== item)
                    : [...e.sel, item],
              );
              s.refresh();
            };
            return (
              <Btn
                key={item.id}
                cls="obj"
                active={selection.has(item)}
                onClick={add}
                disabled={!item.visible || item.locked}
                style={{ top: (start + index) * row, height: row }}
                title={
                  label(item) +
                  " · " +
                  (op?.name || "Unassigned") +
                  (item.locked ? " · Locked" : "") +
                  (!item.visible ? " · Hidden" : "")
                }
                onDoubleClick={() => {
                  e.select([item]);
                  e.fit(true);
                }}
              >
                <b style={{ background: op?.color }} />
                <span className="truncate">{label(item)}</span>
                {!item.visible ? (
                  <EyeOff size={14} />
                ) : item.locked ? (
                  <Lock size={14} />
                ) : (
                  <small>{mm(item.bounds.width)} mm</small>
                )}
              </Btn>
            );
          })}
        </div>
      </div>
      {selection.size > 0 ? (
        <div className="row edit-objects">
          <Btn cls="outline" icon={SlidersHorizontal} onClick={edit}>
            Edit selection
          </Btn>
          <div className="spacer" />
          <Btn
            icon={Copy}
            title="Duplicate"
            onClick={() => e.command("Duplicate")}
          />
          <Btn
            icon={Trash2}
            title="Delete"
            onClick={() => e.command("Delete")}
          />
        </div>
      ) : (
        <small className="hint">
          Shift-click to multi-select · Double-click to fit
        </small>
      )}
    </section>
  );
}

function Operations() {
  const counts = new Map<string, number>();
  for (const item of e.items)
    counts.set(item.data.op, (counts.get(item.data.op) || 0) + 1);
  const selected = new Set(e.sel.map((i) => i.data.op));
  return (
    <section className="operations">
      <h3>
        Operations
        <Btn
          cls="add-op"
          icon={Plus}
          title="Add operation"
          onClick={() => s.open("Operation", operation("Cut", e.ops.length))}
        >
          Add
        </Btn>
      </h3>
      {e.ops.map((o, k) => {
        const active = e.active === o.id;
        const isAssigned = selected.has(o.id);
        return (
          <div
            key={o.id}
            className={
              "op" +
              (active ? " chosen" : "") +
              (!o.visible ? " hidden-op" : "")
            }
          >
            <Btn
              cls="opname"
              title={
                selected.size
                  ? "Assign selection to " + o.name
                  : "Draw on " + o.name
              }
              active={active}
              onClick={() => e.assign(o)}
            >
              <span
                className="op-sample"
                style={{ "--ink": o.color } as React.CSSProperties}
              >
                <svg
                  width="22"
                  height="18"
                  viewBox="0 0 22 18"
                  fill="none"
                  stroke="currentColor"
                  aria-hidden="true"
                >
                  {o.kind === "Engrave" ? (
                    <rect
                      x="3"
                      y="3"
                      width="16"
                      height="12"
                      rx="2"
                      fill="currentColor"
                    />
                  ) : (
                    <rect
                      x="3"
                      y="3"
                      width="16"
                      height="12"
                      rx="2"
                      strokeDasharray={o.kind === "Cut" ? "none" : "3 2"}
                    />
                  )}
                </svg>
              </span>
              <span className="truncate">{o.name || o.kind}</span>
              {isAssigned && (
                <Check size={14} aria-label="Selection uses this operation" />
              )}
              <small className="count">{counts.get(o.id) || 0}</small>
            </Btn>
            {s.advanced && (
              <Btn
                title="Move earlier"
                icon={ChevronUp}
                disabled={!k}
                onClick={() => {
                  e.ops.splice(k, 1);
                  e.ops.splice(k - 1, 0, o);
                  e.commit();
                }}
              />
            )}
            <Btn
              icon={o.visible ? Eye : EyeOff}
              title={
                (o.visible ? "Hide and exclude " : "Show and include ") + o.name
              }
              cls={o.visible ? "" : "marked"}
              onClick={() => {
                o.visible = !o.visible;
                e.commit();
              }}
            />
            <Btn
              icon={o.locked ? Lock : LockOpen}
              title={(o.locked ? "Unlock " : "Lock ") + o.name}
              cls={o.locked ? "marked" : ""}
              onClick={() => {
                o.locked = !o.locked;
                e.commit();
              }}
            />
            <Btn
              icon={SlidersHorizontal}
              title={"Edit " + o.name}
              onClick={() => s.open("Operation", o)}
            />
          </div>
        );
      })}
      <small className="hint">
        {selected.size
          ? "Choose an operation to assign the selection."
          : e.op && (!e.op.visible || e.op.locked)
            ? "Choose a visible, unlocked operation to draw."
            : "New shapes use the highlighted operation."}
      </small>
      {s.advanced && e.op && e.op.kind !== "Guide" && (
        <div className="params" key={e.op.id}>
          <h4 className="truncate">{e.op.name} settings</h4>
          <Params
            full={false}
            op={e.op}
            change={(o) => {
              Object.assign(e.op, o);
              e.mat = { ...e.mat, approved: false };
              e.commit();
            }}
          />
        </div>
      )}
    </section>
  );
}

function MachineDeck() {
  const offline = s.mode === "Offline";
  return (
    <div className="jobfoot">
      <div className="row laser-state">
        <Btn
          cls="machine"
          title="Machine setup"
          onClick={() => s.open("Machine setup")}
        >
          <span className={"dot " + s.mode} />
          <span className="machine-copy">
            <strong>ZING {e.machine.confirmed ? e.machine.name : "CO₂"}</strong>
            <small>
              {offline
                ? "USB disconnected"
                : s.mode === "Simulator"
                  ? "Simulator · " + s.simState
                  : s.port}
            </small>
          </span>
        </Btn>
        {offline ? (
          <Btn
            cls="outline connect"
            icon={Usb}
            onClick={() => s.open("Machine setup")}
          >
            Connect laser
          </Btn>
        ) : (
          <div className="live-controls">
            <Btn icon={Pause} title="Pause" onClick={() => s.panel("Pause")} />
            <Btn icon={Play} title="Resume" onClick={() => s.open("Resume")} />
            <Btn icon={Square} title="Stop" onClick={() => s.panel("Stop")} />
            <Btn
              icon={Settings2}
              title="Setup"
              onClick={() => s.open("Machine setup")}
            />
          </div>
        )}
      </div>
      <div className="run-actions">
        <Btn cls="outline" icon={Scan} onClick={() => s.open("Frame")}>
          Frame
        </Btn>
        <Btn
          cls="outline"
          icon={Plus}
          title="Add to local queue"
          onClick={async () => {
            await s.record("Queue", plan(e).duration);
            s.notify("Added to the local queue");
          }}
        >
          Queue
        </Btn>
      </div>
      <Btn cls="primary fill" icon={Play} onClick={() => s.open("Preview")}>
        Preview job
        <ChevronRight size={16} />
      </Btn>
    </div>
  );
}

function Inspector() {
  const [tab, toggle] = useState("Job setup");
  const resizeFrame = useRef(0);
  const width = (w: number) => Math.max(284, Math.min(480, w));
  useEffect(() => () => cancelAnimationFrame(resizeFrame.current), []);
  return (
    <aside
      className="inspect"
      aria-label="Inspector"
      style={{ width: width(s.panelWidth) }}
    >
      <div
        className="resize"
        role="separator"
        tabIndex={0}
        aria-label="Inspector width"
        aria-orientation="vertical"
        aria-valuemin={284}
        aria-valuemax={480}
        aria-valuenow={Math.round(width(s.panelWidth))}
        title="Drag to resize · Double-click to reset"
        onPointerDown={(ev) => ev.currentTarget.setPointerCapture(ev.pointerId)}
        onPointerMove={(ev) => {
          if (!ev.currentTarget.hasPointerCapture(ev.pointerId)) return;
          s.panelWidth = width(window.innerWidth - ev.clientX);
          if (!resizeFrame.current)
            resizeFrame.current = requestAnimationFrame(() => {
              resizeFrame.current = 0;
              s.refresh();
            });
        }}
        onKeyDown={(ev) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key))
            return;
          ev.stopPropagation();
          ev.preventDefault();
          s.panelWidth =
            ev.key === "Home"
              ? 284
              : ev.key === "End"
                ? 480
                : width(s.panelWidth + (ev.key === "ArrowLeft" ? 10 : -10));
          s.saveSettings();
        }}
        onLostPointerCapture={() => s.saveSettings()}
        onDoubleClick={() => {
          s.panelWidth = 304;
          s.saveSettings();
        }}
      />
      <div className="tabs">
        {["Job setup", "Objects"].map((n) => (
          <Btn
            key={n}
            active={n === tab}
            onClick={() => toggle(n)}
            icon={n === "Objects" ? Layers : SlidersHorizontal}
          >
            {n}
          </Btn>
        ))}
      </div>
      <div
        key={tab}
        className={"body" + (tab === "Objects" ? " object-body" : "")}
      >
        {tab === "Objects" ? (
          <ObjectList edit={() => toggle("Job setup")} />
        ) : (
          <>
            <Dimensions />
            <section className="material-group">
              <h3>
                Material
                <Btn
                  title="Material library"
                  icon={Library}
                  onClick={() => s.open("Material Studio")}
                />
              </h3>
              <Btn cls="material" onClick={() => s.open("Material Studio")}>
                <Swatch mat={e.mat} />
                <div>
                  <strong>{e.mat.name}</strong>
                  <small>
                    {e.mat.thickness} mm · {e.mat.finish || "Natural"}
                  </small>
                </div>
                <ChevronRight size={16} />
              </Btn>
              <div className="meta">
                <span>
                  {e.mat.sw} × {e.mat.sh} mm sheet
                </span>
                {!e.mat.approved && <span className="review">Unverified</span>}
              </div>
            </section>
            <Operations />
          </>
        )}
      </div>
      <MachineDeck />
    </aside>
  );
}

function toolTip(name: string) {
  switch (name) {
    case "Select":
      return e.sel.length
        ? "Arrow keys to move · Shift for 10 mm"
        : "Shift-click to select more · Space to pan";
    case "Pen":
      return "Click for nodes · Drag for handles · Enter to finish";
    case "Nodes":
      return "Double-click an edge to insert · Alt-click a node to remove";
    case "Text":
      return "Click to place text";
    case "Pan":
      return "Drag the bed · Scroll to zoom";
    case "Measure":
      return "Drag between two points";
    case "Line":
      return "Hold Shift for 45° steps · Alt bypasses snapping";
    case "Rectangle":
    case "Ellipse":
    case "Round rect":
      return "Hold Shift for equal sides · Alt bypasses snapping";
    case "Star":
    case "Polygon":
      return "Drag from the centre · Grid & snapping sets the sides";
    default:
      return "Drag to draw · V to select";
  }
}
function App() {
  const [, render] = useReducer((x) => x + 1, 0);
  s.refresh = render;
  const canvas = useRef<HTMLCanvasElement>(null),
    bed = useRef<HTMLCanvasElement>(null),
    measure = useRef<HTMLOutputElement>(null),
    xy = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const unwatch = watchErrors();
    e.init(canvas.current!, bed.current!);
    e.changed = changed;
    e.toast = (t) => s.notify(t);
    e.askText = (pt) => s.open("Text", pt);
    e.dimensions = (value, x = 0, y = 0) => {
      const label = measure.current;
      if (!label) return;
      label.hidden = !value;
      if (!value) return;
      const size = paper.view.viewSize;
      label.textContent = value;
      const tx = x > size.width - 190 ? "calc(-100% - 14px)" : "14px";
      const ty = y > size.height - 48 ? "calc(-100% - 14px)" : "14px";
      label.style.transform =
        "translate(" + x + "px," + y + "px) translate(" + tx + "," + ty + ")";
    };
    e.cursor = (x, y) => {
      if (xy.current)
        xy.current.textContent =
          "X  " + x.toFixed(1) + "    Y  " + y.toFixed(1) + " mm";
    };
    run(async () => {
      await loadFonts();
      await s.init();
      changed();
    });
    const checkDue = () => s.tickUpdates();
    const daily = window.setInterval(checkDue, 30000);
    window.addEventListener("focus", checkDue);
    document.addEventListener("visibilitychange", checkDue);
    let next = 0;
    const poll = setInterval(() => {
      if (g.expires && Date.now() > g.expires) {
        g.setDefault();
        s.log("Safety override expired", "WARN", "Safety");
      }
      if (
        g.armed &&
        !g.busy &&
        !g.stopped &&
        s.last &&
        Date.now() - Math.max(s.last.ts, g.monitorSince) > 3000
      )
        void g.stop("Stale controller readings");
      if (s.mode !== "Offline" && Date.now() > next) {
        next = Date.now() + (g.armed ? 200 : 1200);
        void s.sample();
      }
    }, 150);
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "F12") {
        ev.preventDefault();
        void g.stop();
        return;
      }
      if (g.stopped || g.busy || ev.defaultPrevented || ev.isComposing) return;
      if (s.dialog) return;
      const button = (ev.target as HTMLElement)?.closest("button");
      if (
        button &&
        (ev.key === "Enter" ||
          (ev.key === " " && button.matches(":focus-visible")))
      )
        return;
      if (
        (ev.target as HTMLElement)?.closest(
          "input,select,textarea,[contenteditable]",
        )
      )
        return;
      const k = ev.key.toLowerCase(),
        cmd = ev.metaKey || ev.ctrlKey;

      if (!s.ready) return;
      if (cmd) {
        const name = (
          {
            s: "Save project",
            o: "Open project",
            i: "Import artwork",
            z: ev.shiftKey ? "Redo" : "Undo",
            y: "Redo",
            a: "Select all",
            d: "Duplicate",
            c: "Copy",
            v: "Paste",
            g: ev.shiftKey ? "Ungroup" : "Group",
            k: "Command search",
            l: ev.shiftKey ? "Logs" : undefined,
            n: "New project",
            "0": "Fit bed",
          } as any
        )[k];
        if (name) {
          ev.preventDefault();
          run(() => act(name));
        }
        return;
      }
      if (k === " ") {
        e.space = true;
        ev.preventDefault();
        return;
      }
      if (
        k === "tab" &&
        !ev.shiftKey &&
        (ev.target === document.body || ev.target === canvas.current)
      ) {
        ev.preventDefault();
        act("Focus mode");
        return;
      }
      if (k === "escape") {
        e.use("Select");
        e.select([]);
        s.zen = false;
        s.refresh();
        return;
      }
      if (k === "enter") return e.finish();
      if (["backspace", "delete"].includes(k)) {
        ev.preventDefault();
        run(() => e.command("Delete"));
        return;
      }
      if (k.startsWith("arrow") && e.sel.length) {
        ev.preventDefault();
        const n = ev.shiftKey ? 10 : 1;
        e.command(
          "Move",
          k === "arrowright" ? n : k === "arrowleft" ? -n : 0,
          k === "arrowdown" ? n : k === "arrowup" ? -n : 0,
        );
        return;
      }
      const tool = tools.find((t) => t[2].toLowerCase() === k);
      if (tool && !ev.altKey) {
        e.use(tool[0]);
        canvas.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", key);
    window.onkeyup = (ev) => {
      if (ev.key === " ") e.space = false;
    };
    window.onblur = () => {
      e.space = false;
    };
    window.onpaste = (ev) => {
      if (
        s.dialog ||
        g.stopped ||
        g.busy ||
        (ev.target as HTMLElement)?.closest("input,select,textarea")
      )
        return;
      const f = ev.clipboardData?.files[0];
      if (f) run(() => importFile(f));
    };
    return () => {
      unwatch();
      clearInterval(poll);
      window.clearInterval(daily);
      window.removeEventListener("focus", checkDue);
      document.removeEventListener("visibilitychange", checkDue);
      window.removeEventListener("keydown", key);
    };
  }, []);
  return (
    <main
      className={s.theme + (s.advanced ? " advanced" : "")}
      style={{ "--accent": s.accent } as any}
      onDragEnter={(ev) => {
        if (
          !s.dialog &&
          !g.stopped &&
          !g.busy &&
          ev.dataTransfer.types.includes("Files")
        )
          ev.currentTarget.classList.add("dragging");
      }}
      onDragLeave={(ev) => {
        if (!(
          ev.relatedTarget instanceof Node &&
          ev.currentTarget.contains(ev.relatedTarget)
        ))
          ev.currentTarget.classList.remove("dragging");
      }}
      onDrop={(ev) => {
        ev.currentTarget.classList.remove("dragging");
        ev.preventDefault();
        if (!s.dialog && !g.stopped && !g.busy)
          run(() => importFile(ev.dataTransfer.files[0]));
      }}
      onDragOver={(ev) => {
        ev.preventDefault();
        ev.dataTransfer.dropEffect =
          s.dialog || g.stopped || g.busy ? "none" : "copy";
      }}
    >
      <QuickSafety />
      {!s.zen && <Top />}
      <div className="work">
        {!s.zen && <Tools />}
        <div className="surface">
          <canvas ref={bed} aria-hidden="true" className="bed" />
          <canvas
            ref={canvas}
            aria-label="Drawing canvas"
            tabIndex={-1}
            className="drawing"
            style={{
              cursor: ["Pan", "Hand"].includes(e.tool)
                ? "grab"
                : e.tool === "Select"
                  ? "default"
                  : "crosshair",
            }}
          />
          <output hidden ref={measure} className="measure" aria-live="off" />
          <span className="drop-target">
            <FileInput size={22} />
            Drop a file to import
          </span>
          {s.zen && (
            <Btn cls="exit" icon={PanelRight} onClick={() => act("Focus mode")}>
              Exit focus
            </Btn>
          )}
        </div>
        {!s.zen && <Inspector />}
      </div>
      <div className="status">
        <Btn
          cls="bed-info"
          title="Bed size and machine setup"
          onClick={() => s.open("Machine setup")}
        >
          <span className={"dot " + s.mode} />
          {s.mode}
          <i />
          <span>
            {e.machine.w} × {e.machine.h} mm
            {e.machine.confirmed ? "" : " · Draft bed"}
          </span>
        </Btn>
        <i />
        <span className="coords" ref={xy}>
          X 0.0 Y 0.0 mm
        </span>
        <i />
        <span className="tool-name">{e.tool}</span>
        <span className="status-tip">{toolTip(e.tool)}</span>
        <div className="spacer" />
        <span>
          {e.sel.length || e.items.length}{" "}
          {e.sel.length ? "selected" : "objects"}
        </span>
        <i />
        {s.lastSave && (
          <span className="saved" title={"Last local save at " + s.lastSave}>
            <History size={13} />
            Saved {s.lastSave}
          </span>
        )}
        <Btn
          icon={BookOpen}
          title="User guide"
          onClick={() => s.open("User guide")}
        >
          Guide
        </Btn>
      </div>
      {g.stopped ? <StopAlert /> : s.dialog && <Dialogs key={s.dialog} />}
      {s.message && (
        <div
          role="status"
          className="toast"
          onClick={() => {
            s.message = "";
            s.refresh();
          }}
        >
          {s.message}
        </div>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);

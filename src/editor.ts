import paper from "paper";
import C from "clipper-lib";
import { parse, Font } from "opentype.js";
import roboto from "@fontsource/roboto/files/roboto-latin-400-normal.woff?url";
import slab from "@fontsource/roboto-slab/files/roboto-slab-latin-400-normal.woff?url";
import oswald from "@fontsource/oswald/files/oswald-latin-600-normal.woff?url";
import pacifico from "@fontsource/pacifico/files/pacifico-latin-400-normal.woff?url";
import { Op, operation, Doc, initial, mats, mm, Point } from "./model";
const P = paper.Point,
  R = paper.Rectangle;
export const fonts: Record<string, Font> = {};
export async function loadFonts() {
  for (const [name, url] of Object.entries({
    Roboto: roboto,
    Oswald: oswald,
    "Roboto Slab": slab,
    Pacifico: pacifico,
  }))
    fonts[name] = parse(await (await fetch(url)).arrayBuffer());
}
export const bounds = (items: paper.Item[]) =>
  items.reduce(
    (a, i) => (a ? a.unite(i.bounds) : i.bounds.clone()),
    null as paper.Rectangle | null,
  );
const paths = (item: paper.Item): paper.Path[] =>
  item instanceof paper.Path ? [item] : (item.children || []).flatMap(paths);
export function poly(path: paper.Path) {
  const clone = path.clone({ insert: false });
  clone.flatten(0.035);
  const pts = clone.segments.map(
    (s) => [mm(s.point.x), mm(s.point.y)] as Point,
  );
  if (clone.closed && pts.length) pts.push(pts[0]);
  return pts;
}
export function offset(points: Point[][], d: number) {
  const co = new C.ClipperOffset(2, 20);
  const q = points.map((arr) =>
    arr.map(([x, y]) => ({ X: Math.round(x * 1000), Y: Math.round(y * 1000) })),
  );
  co.AddPaths(q, C.JoinType.jtRound, C.EndType.etClosedPolygon);
  const out: C.Paths = [];
  co.Execute(out, d * 1000);
  return out.map((arr) =>
    [...arr, arr[0]].map((t) => [t.X / 1000, t.Y / 1000] as Point),
  );
}
export function restore(json: string) {
  // Only local vector primitives and embedded image data enter Paper's deserialiser.
  const allowed = new Set([
    "Group",
    "Path",
    "CompoundPath",
    "Raster",
    "Shape",
    "Point",
    "Size",
    "Rectangle",
    "Matrix",
    "Color",
    "Segment",
  ]);
  const data = JSON.parse(json, (k, v) => {
    if (
      ["__proto__", "prototype", "constructor", "onLoad", "onError"].includes(k)
    )
      throw Error("Invalid drawing");
    if (k === "source" && !/^data:image\/(png|jpeg|webp);base64,/.test(v))
      throw Error("External image blocked");
    if (
      Array.isArray(v) &&
      typeof v[0] === "string" &&
      v.length === 2 &&
      typeof v[1] === "object" &&
      !allowed.has(v[0])
    )
      throw Error("Unsupported drawing element " + v[0]);
    return v;
  });
  if (!Array.isArray(data) || data.some((el) => !allowed.has(el[0])))
    throw Error("Invalid drawing data");
  return data;
}
export class Editor {
  ops: Op[] = [];
  mat = mats[0];
  machine = { ...initial };
  title = "North Ridge";
  active = "";
  tool = "Select";
  grid = true;
  snap = true;
  spacing = 5;
  angle = 0;
  radius = 4;
  sides = 6;
  fitZoom = 1;
  private fitted = true;
  private drawnHandles: paper.Point[] = [];
  private zoomFrame = 0;
  private measurement?: { start: paper.Point; end: paper.Point };
  dimensions = (value: string, x = 0, y = 0) => {};
  history: string[] = [];
  future: string[] = [];
  clip = "";
  selection: paper.Item[] = [];
  hover = "";
  space = false;
  drawing?: paper.Path;
  temp?: paper.Item;
  changed = () => {};
  toast = (s: string) => {};
  askText = (pt: paper.Point) => {};
  cursor = (x: number, y: number) => {};
  guide?: paper.Point;
  layer!: paper.Layer;
  canvas!: HTMLCanvasElement;
  overlay!: HTMLCanvasElement;
  get items() {
    return this.layer?.children || [];
  }
  get sel() {
    return this.selection.filter((x) => x.parent && x.visible && !x.locked);
  }
  get box() {
    return bounds(this.sel);
  }
  get op() {
    return this.ops.find((o) => o.id === this.active) || this.ops[0];
  }
  get z() {
    return paper.view.zoom;
  }
  init(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement) {
    this.canvas = canvas;
    this.overlay = overlay;
    paper.setup(canvas);
    this.layer = paper.project.activeLayer;
    this.reset();
    const ro = new ResizeObserver(() => {
      const centre = paper.view.center.clone();
      this.size();
      if (this.fitted) this.fit();
      else {
        // A panel resize should leave detail work at the same scale and centre.
        this.fitZoom = this.bedScale();
        paper.view.center = centre;
        this.paint();
        this.changed();
      }
    });
    ro.observe(canvas.parentElement!);
    this.size();
    this.fit();
    this.events();
  }
  size() {
    const { width, height } =
      this.canvas.parentElement!.getBoundingClientRect();
    paper.view.viewSize = new paper.Size(width, height);
    this.overlay.width = width * devicePixelRatio;
    this.overlay.height = height * devicePixelRatio;
  }
  reset(title = "Untitled") {
    this.layer.removeChildren();
    this.selection = [];
    this.drawing = undefined;
    this.temp = undefined;
    this.title = title;
    this.ops = [
      operation("Engrave", 2),
      operation("Score", 1),
      operation("Cut", 0),
    ];
    this.active = this.ops[2].id;
    this.history = [];
    this.future = [];
  }
  state() {
    return JSON.stringify({
      ops: this.ops,
      active: this.active,
      drawing: this.json(),
      title: this.title,
      mat: this.mat,
    });
  }
  json(items = this.items) {
    return JSON.stringify(
      items.map((i) => i.exportJSON({ asString: false, precision: 6 })),
    );
  }
  place(json: string) {
    const data = restore(json);
    const out: paper.Item[] = [];
    try {
      for (const v of data) {
        const i = (paper as any).Base.importJSON(v) as paper.Item;
        this.layer.addChild(i);
        out.push(i);
      }
      return out;
    } catch (e) {
      out.forEach((i) => i.remove());
      throw e;
    }
  }
  load(d: Doc, local = false) {
    const old = this.items.slice();
    this.place(d.drawing);
    old.forEach((i) => i.remove());
    this.selection = [];
    this.drawing = undefined;
    this.temp = undefined;
    this.title = d.title;
    this.ops = d.ops;
    this.mat = d.material;
    this.active = this.ops.at(-1)!.id;
    if (local) this.machine = d.machine;
    this.history = [];
    this.future = [];
    this.commit();
    this.fit();
  }
  snapshot(): Doc {
    paper.view.update();
    const thumb = document.createElement("canvas");
    thumb.width = 320;
    thumb.height = 200;
    const ctx = thumb.getContext("2d")!;
    ctx.fillStyle = "#fbfbfa";
    ctx.fillRect(0, 0, 320, 200);
    ctx.drawImage(this.canvas, 0, 0, 320, 200);
    return {
      version: 1,
      title: this.title,
      ops: structuredClone(this.ops),
      machine: { ...this.machine },
      material: structuredClone(this.mat),
      drawing: this.json(),
      preview: thumb.toDataURL(),
    };
  }
  undo(redo = false) {
    if (this.drawing) this.finish();
    const a = redo ? this.future : this.history,
      b = redo ? this.history : this.future;
    if (redo) {
      if (!a.length) return;
      b.push(a.pop()!);
    } else {
      if (a.length < 2) return;
      b.push(a.pop()!);
    }
    const d = JSON.parse(this.history.at(-1)!);
    this.layer.removeChildren();
    this.selection = [];
    this.place(d.drawing);
    this.mat = d.mat;
    this.ops = d.ops;
    this.active = d.active;
    this.title = d.title;
    this.sync();
    this.changed();
  }
  commit() {
    this.sync();
    const s = this.state();
    if (s !== this.history.at(-1)) {
      this.history.push(s);
      this.future = [];
    }
    this.changed();
  }
  style(i: paper.Item, op = this.op) {
    i.data.op = op.id;
    i.visible = op.visible;
    i.locked = op.locked;
    if (i instanceof paper.Group) {
      i.children.forEach((c) => this.style(c, op));
      return;
    }
    if (i instanceof paper.Raster) return;
    i.strokeScaling = false;
    i.strokeWidth = 1.4;
    i.strokeColor = new paper.Color(op.color);
    i.fillColor =
      op.kind === "Engrave" && !(i instanceof paper.Path && !i.closed)
        ? new paper.Color(op.color)
        : null;
    i.fillRule = "evenodd";
    i.strokeJoin = "round";
    i.strokeCap = "round";
  }
  sync() {
    for (const i of this.items)
      this.style(i, this.ops.find((o) => o.id === i.data.op) || this.op);
    this.select(this.sel);
  }
  select(items: paper.Item[]) {
    this.layer.selected = false;
    this.selection = items;
    for (const i of this.sel) {
      i.selectedColor = new paper.Color("#1670e3");
      if (this.tool === "Nodes") i.fullySelected = true;
    }
    this.paint();
  }
  assign(o: Op) {
    this.active = o.id;
    this.sel.forEach((i) => this.style(i, o));
    this.commit();
  }
  add(i: paper.Item, idx?: number) {
    this.style(i, idx === undefined ? this.op : this.ops[idx]);
    return i;
  }
  private bedScale() {
    const { width, height } = paper.view.viewSize;
    return Math.max(
      0.01,
      Math.min((width - 100) / this.machine.w, (height - 86) / this.machine.h),
    );
  }
  fit(selection = false) {
    const box = selection ? this.box : null;
    this.fitted = !box;
    const { width, height } = paper.view.viewSize;
    this.fitZoom = this.bedScale();
    paper.view.zoom = box
      ? Math.max(
          0.01,
          Math.min(
            100,
            (width - 96) / (box.width || 1),
            (height - 96) / (box.height || 1),
          ),
        )
      : this.fitZoom;
    paper.view.center = box
      ? box.center
      : new P(this.machine.w / 2, this.machine.h / 2);
    this.paint();
    this.changed();
  }
  zoom(f: number, at = paper.view.center) {
    const old = this.z;
    paper.view.zoom = Math.max(
      Math.min(0.04, this.fitZoom),
      Math.min(160, this.z * f),
    );
    this.fitted = false;
    paper.view.center = at.add(
      paper.view.center.subtract(at).multiply(old / this.z),
    );
    if (!this.zoomFrame)
      this.zoomFrame = requestAnimationFrame(() => {
        this.zoomFrame = 0;
        this.paint();
        this.changed();
      });
  }
  paint() {
    const el = this.overlay,
      c = el.getContext("2d")!,
      d = devicePixelRatio;
    c.setTransform(d, 0, 0, d, 0, 0);
    const { width: w, height: h } = paper.view.viewSize;
    c.clearRect(0, 0, w, h);
    const v = (pt: paper.Point) => paper.view.projectToView(pt),
      a = v(new P(0, 0)),
      b = v(new P(this.machine.w, this.machine.h));
    const line = (x, y, X, Y, color = "#c6c9ce") => {
      c.strokeStyle = color;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(X, Y);
      c.stroke();
    };
    c.fillStyle = "#fafbf9";
    c.shadowColor = "#0004";
    c.shadowBlur = 17;
    c.shadowOffsetY = 3;
    c.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    c.shadowColor = "transparent";
    let unit = this.spacing > 0 ? this.spacing : 5;
    while (unit * this.z < 11) unit *= 2;
    c.font = '500 10.5px "Inter Variable", sans-serif';
    const theme = getComputedStyle(el);
    const marks = theme.getPropertyValue("--sub");
    const ticksInk = theme.getPropertyValue("--muted");
    const ticks = (x: boolean) => {
      const min = x ? a.x : a.y,
        inside = x ? a.y < 23 : a.x < 40;
      c.fillStyle = inside ? "#535e6c" : marks;
      for (
        let i = Math.max(0, Math.floor(-min / unit / this.z));
        i * unit <= (x ? this.machine.w : this.machine.h);
        i++
      ) {
        let k = Math.round(min + i * unit * this.z) + 0.5;
        if (k > (x ? w : h)) break;
        const major = i % 5 === 0;
        if (this.grid) {
          const color = major ? "#d6dce0" : "#eaedef";
          if (x) line(k, a.y, k, b.y, color);
          else line(a.x, k, b.x, k, color);
        }
        if (x) {
          line(
            k,
            Math.max(23, a.y) - 2,
            k,
            Math.max(23, a.y) - (major ? 8 : 5),
            ticksInk,
          );
          if (major) {
            c.textAlign = "center";
            c.fillText("" + mm(i * unit), k, Math.max(23, a.y) - 12);
          }
        } else {
          line(
            Math.max(40, a.x) - 2,
            k,
            Math.max(40, a.x) - (major ? 8 : 5),
            k,
            ticksInk,
          );
          if (major) {
            c.textAlign = "right";
            c.fillText("" + mm(i * unit), Math.max(40, a.x) - 11, k + 3);
          }
        }
      }
    };
    ticks(true);
    ticks(false);
    c.strokeStyle = "#a1a8ac";
    c.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    const ox = this.machine.origin.includes("right") ? b.x : a.x,
      oy = this.machine.origin.includes("Upper") ? a.y : b.y;
    c.strokeStyle = "#e2561c";
    c.lineWidth = 1.8;
    c.beginPath();
    c.arc(ox, oy, 5, 0, 7);
    c.stroke();
    line(ox - 9, oy, ox + 9, oy, "#e2561c");
    line(ox, oy - 9, ox, oy + 9, "#e2561c");
    c.lineWidth = 1;
    if (this.guide) {
      const g = v(this.guide);
      c.setLineDash([3, 4]);
      line(g.x, a.y, g.x, b.y, "#e59369");
      line(a.x, g.y, b.x, g.y, "#e59369");
      c.setLineDash([]);
    }
    if (this.measurement) {
      const from = v(this.measurement.start),
        to = v(this.measurement.end);
      c.lineWidth = 1.5;
      const color = "#0968d6";
      line(from.x, from.y, to.x, to.y, color);
      c.fillStyle = color;
      for (const t of [from, to]) {
        c.beginPath();
        c.arc(t.x, t.y, 3.5, 0, 2 * Math.PI);
        c.fill();
      }
      c.lineWidth = 1;
    }
    const box = this.box;
    this.drawnHandles = box && this.tool !== "Nodes" ? this.handles(box) : [];
    if (box && this.tool !== "Nodes") {
      const l = v(box.topLeft),
        r = v(box.bottomRight);
      c.strokeStyle = "#1973e8";
      c.strokeRect(l.x, l.y, r.x - l.x, r.y - l.y);
      c.fillStyle = "#fff";
      for (const j of this.drawnHandles) {
        const t = v(j);
        c.fillRect(t.x - 3, t.y - 3, 6, 6);
        c.strokeRect(t.x - 3, t.y - 3, 6, 6);
      }
    }
  }
  handles(b: paper.Rectangle) {
    return [
      b.topLeft,
      b.topRight,
      b.bottomRight,
      b.bottomLeft,
      b.topCenter,
      b.rightCenter,
      b.bottomCenter,
      b.leftCenter,
    ];
  }
  point(raw: paper.Point) {
    this.guide = undefined;
    if (!this.snap) return raw;
    const selected = new Set(this.selection);
    const pt = raw.clone(),
      r = 6 / this.z;
    for (const k of ["x", "y"] as const) {
      const nearest = Math.round(pt[k] / this.spacing) * this.spacing;
      let gap = Math.min(r, Math.abs(nearest - pt[k]));
      if (Math.abs(nearest - pt[k]) <= r) pt[k] = nearest;
      for (const i of this.items) {
        if (
          selected.has(i) ||
          !i.visible ||
          i === this.temp ||
          i === this.drawing
        )
          continue;
        for (const n of [
          i.bounds.topLeft[k],
          i.bounds.center[k],
          i.bounds.bottomRight[k],
        ])
          if (Math.abs(raw[k] - n) < gap) {
            gap = Math.abs(raw[k] - n);
            pt[k] = n;
            this.guide = pt;
          }
      }
    }
    return pt;
  }
  finish() {
    if (this.drawing) {
      if (this.drawing.segments.length < 2) this.drawing.remove();
      this.drawing = undefined;
      this.commit();
    }
  }
  use(name: string) {
    this.finish();
    this.tool = name;
    this.select(this.sel);
    this.changed();
  }
  private distanceLabel(start: paper.Point, end: paper.Point) {
    return (
      mm(end.getDistance(start)) +
      " mm · " +
      mm(end.subtract(start).angle) +
      "°"
    );
  }
  events() {
    const c = this.canvas;
    let start: paper.Point,
      prev: paper.Point,
      mode = "",
      initial: paper.Item[] = [],
      marquee: paper.Path | undefined,
      anchor: paper.Point,
      handle = -1,
      node: paper.HitResult | null = null,
      origin: paper.Rectangle;
    const raw = (e: MouseEvent) =>
      paper.view.viewToProject(new P(e.offsetX, e.offsetY));
    const hit = (pt: paper.Point, n = false) =>
      this.layer.hitTest(pt, {
        segments: n,
        handles: n,
        stroke: true,
        fill: true,
        tolerance: 6 / this.z,
      });
    c.onwheel = (e) => {
      e.preventDefault();
      const pixels =
        e.deltaY *
        (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? c.clientHeight : 1);
      this.zoom(
        Math.exp(-Math.max(-500, Math.min(500, pixels)) * 0.002),
        raw(e),
      );
    };
    c.oncontextmenu = (e) => {
      e.preventDefault();
      this.finish();
    };
    c.onpointerdown = (e) => {
      if (e.button === 2 || !e.isPrimary) return;
      c.focus({ preventScroll: true });
      c.setPointerCapture(e.pointerId);
      const pt = raw(e);
      prev = pt;
      start = pt;
      mode = this.tool;
      if (this.space || e.button === 1 || mode === "Pan") {
        this.fitted = false;
        mode = "pan";
        c.style.cursor = "grabbing";
        return;
      }
      if (mode === "Select" || mode === "Nodes") {
        if (this.box && mode === "Select") {
          origin = this.box;
          handle = this.handles(origin).findIndex(
            (a) => a.getDistance(pt) < 7 / this.z,
          );
          if (handle >= 0) {
            anchor = this.handles(origin)[[2, 3, 0, 1, 6, 7, 4, 5][handle]];
            mode = "resize";
            return;
          }
        }
        node = hit(pt, mode === "Nodes");
        if (node) {
          let item = node.item;
          while (item.parent !== this.layer && item.parent) item = item.parent;
          const was = this.sel.includes(item);
          this.select(
            e.shiftKey
              ? was
                ? this.sel.filter((i) => i !== item)
                : [...this.sel, item]
              : was
                ? this.sel
                : [item],
          );
          if (mode === "Nodes" && node.segment) {
            mode = "node";
            if (e.altKey) {
              node.segment.remove();
              mode = "";
              this.commit();
            }
          } else {
            mode = "move";
            if (this.box) origin = this.box;
          }
        } else {
          initial = e.shiftKey ? this.sel : [];
          this.select(initial);
          mode = "marquee";
        }
        this.changed();
        return;
      }
      if (mode === "Measure") {
        start = e.altKey ? pt : this.point(pt);
        return;
      }
      if (!this.op.visible || this.op.locked) {
        this.toast("Choose a visible, unlocked operation");
        mode = "";
        return;
      }
      if (mode !== "Text") this.select([]);
      start = e.altKey ? pt : this.point(pt);
      if (mode === "Text") {
        this.askText(start);
        mode = "";
        return;
      }
      if (mode === "Pen") {
        if (!this.drawing)
          this.drawing = this.add(new paper.Path()) as paper.Path;
        if (
          this.drawing.segments.length > 2 &&
          this.drawing.firstSegment.point.getDistance(pt) < 8 / this.z
        ) {
          this.drawing.closed = true;
          this.finish();
          mode = "";
          return;
        }
        this.drawing.add(start);
        return;
      }
      if (mode === "Freehand") {
        this.temp = this.add(new paper.Path([pt]));
        return;
      }
    };
    c.onpointermove = (e) => {
      if (!e.isPrimary) return;
      const pt = raw(e);
      this.cursor(pt.x, pt.y);
      if (!mode) {
        if (this.tool === "Select") {
          const index = this.drawnHandles.findIndex(
            (a) => a.getDistance(pt) < 7 / this.z,
          );
          const cursor = [
            "nwse",
            "nesw",
            "nwse",
            "nesw",
            "ns",
            "ew",
            "ns",
            "ew",
          ][index];
          c.style.cursor = this.space
            ? "grab"
            : cursor
              ? cursor + "-resize"
              : "default";
        }
        return;
      }
      if (mode === "pan") {
        paper.view.center = paper.view.center.add(prev.subtract(pt));
        this.paint();
        return;
      }
      if (e.altKey) this.guide = undefined;
      const at =
        e.altKey || ["move", "marquee", "Pen", "Freehand"].includes(mode)
          ? pt
          : this.point(pt);
      if (mode === "move" && this.sel.length) {
        const wanted = origin.topLeft.add(pt.subtract(start)),
          to = e.altKey ? wanted : this.point(wanted),
          delta = to.subtract(this.box!.topLeft);
        this.sel.forEach((i) => i.translate(delta));
      } else if (mode === "resize" && this.box) {
        const q = this.handles(this.box)[handle].subtract(anchor),
          d = at.subtract(anchor);
        let sx = q.x ? Math.max(0.01, d.x / q.x) : 1,
          sy = q.y ? Math.max(0.01, d.y / q.y) : 1;
        if (e.shiftKey) sx = sy = Math.abs(q.x) > Math.abs(q.y) ? sx : sy;
        if (Number.isFinite(sx * sy))
          this.sel.forEach((i) => i.scale(sx, sy, anchor));
      } else if (mode === "node" && node?.segment) {
        const s = node.segment;
        if (node.type === "handle-in") s.handleIn = at.subtract(s.point);
        else if (node.type === "handle-out") s.handleOut = at.subtract(s.point);
        else s.point = at;
      } else if (mode === "marquee") {
        marquee?.remove();
        marquee = new paper.Path.Rectangle(new R(start, pt));
        marquee.strokeColor = new paper.Color("#1577ed");
        marquee.strokeScaling = false;
        marquee.fillColor = new paper.Color(0, 0.4, 1, 0.06);
      } else if (mode === "Pen" && this.drawing) {
        const s = this.drawing.lastSegment;
        s.handleOut = pt.subtract(start);
        s.handleIn = start.subtract(pt);
      } else if (mode === "Freehand") {
        (this.temp as paper.Path).add(pt);
      } else if (mode === "Measure") {
        this.measurement = { start, end: at };
        this.dimensions(this.distanceLabel(start, at), e.offsetX, e.offsetY);
      } else if (
        [
          "Rectangle",
          "Round rect",
          "Ellipse",
          "Star",
          "Polygon",
          "Line",
          "Arc",
        ].includes(mode)
      ) {
        this.temp?.remove();
        let d = at.subtract(start);
        if (e.shiftKey) {
          if (mode === "Line") d.angle = Math.round(d.angle / 45) * 45;
          else d.y = Math.sign(d.y || 1) * Math.abs(d.x);
        }
        const to = start.add(d),
          rect = new R(start, to);
        let shape: paper.Path;
        switch (mode) {
          case "Line":
            shape = new paper.Path.Line(start, to);
            break;
          case "Star":
            shape = new paper.Path.Star(
              start,
              this.sides,
              d.length * 0.47,
              d.length,
            );
            break;
          case "Polygon":
            shape = new paper.Path.RegularPolygon(start, this.sides, d.length);
            break;
          case "Ellipse":
            shape = new paper.Path.Ellipse(rect);
            break;
          case "Arc":
            shape = d.length
              ? new paper.Path.Arc(
                  start,
                  start
                    .add(d.divide(2))
                    .add(d.rotate(90, new P(0, 0)).multiply(0.4)),
                  to,
                )
              : new paper.Path();
            break;
          default:
            shape = new paper.Path.Rectangle(
              rect,
              new paper.Size(
                mode === "Rectangle" ? 0 : this.radius,
                mode === "Rectangle" ? 0 : this.radius,
              ),
            );
        }
        this.temp = this.add(shape);
      }
      const box = mode === "resize" ? this.box : this.temp?.bounds;
      if (box && mode !== "Freehand")
        this.dimensions(
          mm(box.width) + " × " + mm(box.height) + " mm",
          e.offsetX,
          e.offsetY,
        );
      prev = pt;
      this.paint();
    };
    c.onpointerup = (e) => {
      if (!e.isPrimary) return;
      this.dimensions("");
      if (mode === "pan")
        c.style.cursor =
          this.tool === "Pan"
            ? "grab"
            : this.tool === "Select"
              ? "default"
              : "crosshair";
      if (this.measurement) {
        this.toast(
          this.distanceLabel(this.measurement.start, this.measurement.end),
        );
        this.measurement = undefined;
      }
      if (marquee) {
        const r = marquee.bounds.clone();
        marquee.remove();
        marquee = undefined;
        this.select([
          ...new Set([
            ...initial,
            ...this.items.filter(
              (i) => i.visible && !i.locked && r.contains(i.bounds),
            ),
          ]),
        ]);
      }
      if (this.temp) {
        if (mode === "Freehand")
          (this.temp as paper.Path).simplify(0.7 / this.z);
        if (this.temp.bounds.width + this.temp.bounds.height < 0.1)
          this.temp.remove();
        else this.select([this.temp]);
        this.temp = undefined;
      }
      this.guide = undefined;
      if (mode === "marquee") this.changed();
      else if (mode && !["Pen", "pan", "Measure"].includes(mode)) this.commit();
      mode = "";
      this.paint();
    };
    c.onpointercancel = c.onpointerup;
    c.ondblclick = (e) => {
      if (this.tool === "Pen") {
        this.finish();
        this.use("Select");
        return;
      }
      const res = hit(raw(e), true);
      if (this.tool === "Nodes" && res?.location) {
        res.location.path.divideAt(res.location);
        this.commit();
      } else if (res?.item) {
        this.use("Nodes");
      }
    };
  }

  text(
    value: string,
    face: string,
    height: number,
    at: paper.Point,
    spacing = 0,
    curve = false,
  ) {
    const f = fonts[face],
      path = this.sel[0],
      parts: paper.Item[] = [];
    if (!f || !value.trim())
      throw Error("Choose text and a locally available font");
    if (curve && !(path instanceof paper.Path))
      throw Error("Select a single path for curved text");
    const size = (height * f.unitsPerEm) / (f.charToGlyph("H").yMax || 700);
    let x = 0;
    for (const letter of value) {
      const g = f.charToGlyph(letter);
      if (!g.index) throw Error("Font lacks character " + letter);
      const step = ((g.advanceWidth || 500) * size) / f.unitsPerEm;
      if (letter !== " ") {
        const d = g.getPath(x, 0, size).toPathData(4),
          i = new paper.CompoundPath(d);
        parts.push(i);
        if (curve && path instanceof paper.Path) {
          const t = x + step / 2;
          if (t > path.length) {
            parts.forEach((a) => a.remove());
            throw Error("Text is longer than path");
          }
          const pt = path.getPointAt(t);
          i.translate(pt.subtract(new P(t, 0)));
          i.rotate(path.getTangentAt(t).angle, pt);
        }
      }
      x += step + spacing;
    }
    const group = this.add(new paper.Group(parts));
    group.data.text = { value, face, height, spacing };
    if (!curve) group.position = at;
    return group;
  }
  command(name: string, n = 0, m = 0, gap = 5) {
    const a = this.sel,
      b = this.box;
    if (name === "Undo") return this.undo();
    if (name === "Redo") return this.undo(true);
    if (name === "Select all") {
      this.select(this.items.filter((i) => !i.locked && i.visible));
      this.changed();
      return;
    }
    if (name === "Paste" && this.clip) {
      const copy = this.place(this.clip);
      copy.forEach((i) => i.translate(new P(6, 6)));
      this.select(copy);
      this.commit();
      return;
    }
    if (!b || !a.length) throw Error("Select artwork first");
    const requireN = (x = 2) => {
      if (a.length < x) throw Error("Select at least " + x + " objects");
    };
    const anchor = b.topLeft;
    switch (name) {
      case "Delete":
        a.forEach((i) => i.remove());
        this.select([]);
        break;
      case "Copy":
        this.clip = this.json(a);
        this.toast("Copied selection");
        return;
      case "Duplicate":
        this.clip = this.json(a);
        return this.command("Paste");
      case "Group":
        requireN();
        if (new Set(a.map((i) => i.data.op)).size > 1)
          throw Error("Group objects on the same operation");
        this.select([
          this.add(
            new paper.Group(a),
            this.ops.findIndex((o) => o.id === a[0].data.op),
          ),
        ]);
        break;
      case "Ungroup": {
        const parts: paper.Item[] = [];
        for (const i of a)
          if (i instanceof paper.Group) {
            parts.push(...i.removeChildren());
            i.remove();
          } else parts.push(i);
        this.layer.addChildren(parts);
        this.select(parts);
        break;
      }
      case "Outline":
        a.forEach((i) => delete i.data.text);
        break;
      case "Front":
        a.forEach((i) => i.bringToFront());
        break;
      case "Back":
        a.reverse().forEach((i) => i.sendToBack());
        break;
      case "Move":
        a.forEach((i) => i.translate(new P(n, m)));
        break;
      case "X":
      case "Y":
        a.forEach((i) =>
          i.translate(name === "X" ? new P(n - b.x, 0) : new P(0, n - b.y)),
        );
        break;
      case "W":
      case "H":
        if (n <= 0 || !(name === "W" ? b.width : b.height)) return;
        a.forEach((i) => {
          const k = n / (name === "W" ? b.width : b.height);
          i.scale(name === "W" || m ? k : 1, name === "H" || m ? k : 1, anchor);
        });
        break;
      case "Rotate":
        a.forEach((i) => i.rotate(n, b.center));
        break;
      case "Mirror X":
      case "Mirror Y":
        a.forEach((i) =>
          i.scale(
            name === "Mirror X" ? -1 : 1,
            name === "Mirror Y" ? -1 : 1,
            b.center,
          ),
        );
        break;
      case "Centre on bed":
        a.forEach((i) =>
          i.translate(
            new P(this.machine.w / 2, this.machine.h / 2).subtract(b.center),
          ),
        );
        break;
      case "Left":
      case "Right":
      case "Top":
      case "Bottom":
      case "Center":
      case "Middle":
        requireN();
        a.forEach((i) => {
          const r = i.bounds;
          i.translate(
            new P(
              name === "Left"
                ? b.left - r.left
                : name === "Right"
                  ? b.right - r.right
                  : name === "Center"
                    ? b.center.x - r.center.x
                    : 0,
              name === "Top"
                ? b.top - r.top
                : name === "Bottom"
                  ? b.bottom - r.bottom
                  : name === "Middle"
                    ? b.center.y - r.center.y
                    : 0,
            ),
          );
        });
        break;
      case "Distribute X":
      case "Distribute Y": {
        requireN(3);
        const k = name.endsWith("X") ? "x" : "y";
        a.sort((i, j) => i.position[k] - j.position[k]);
        const base = a[0].position[k],
          step = (a.at(-1)!.position[k] - base) / (a.length - 1);
        a.forEach((i, j) => (i.position[k] = base + j * step));
        break;
      }
      case "Unite":
      case "Subtract":
      case "Intersect":
      case "Exclude":
      case "Divide": {
        requireN();
        if (
          !a.every((i) => i instanceof paper.PathItem) ||
          (name === "Divide" && a.length !== 2)
        )
          throw Error("Select compatible vector paths");
        let result = a[0] as paper.PathItem;
        for (const other of a.slice(1)) {
          const before = result;
          result = (before as any)[name.toLowerCase()](other);
          if (before !== a[0]) before.remove();
        }
        if (!result.bounds.width && !result.bounds.height) {
          result.remove();
          throw Error("Operation would remove all geometry");
        }
        this.style(
          result,
          this.ops.find((o) => o.id === a[0].data.op),
        );
        a.forEach((i) => i.remove());
        this.select([result]);
        break;
      }
      case "Join":
        requireN();
        if (!a.every((i) => i instanceof paper.Path && !i.closed))
          throw Error("Choose open paths");
        a.slice(1).forEach((i) => (a[0] as paper.Path).join(i as paper.Path));
        this.select([a[0]]);
        break;
      case "Close":
      case "Smooth":
      case "Simplify":
        a.flatMap(paths).forEach((i) => {
          if (name === "Close") i.closed = true;
          else if (name === "Simplify") i.simplify(n || 0.15);
          else i.smooth();
        });
        break;
      case "Offset": {
        const lines = a.flatMap(paths);
        if (lines.some((i) => !i.closed))
          throw Error("Offset requires closed shapes");
        const results = offset(lines.map(poly), n).map(
          (q) => new paper.Path({ segments: q.slice(0, -1), closed: true }),
        );
        if (!results.length) throw Error("Offset produces empty geometry");
        this.select([this.add(new paper.CompoundPath({ children: results }))]);
        break;
      }
      case "Grid array":
      case "Radial array": {
        const radial = name === "Radial array",
          copies = radial ? n : n * m;
        if (
          !Number.isInteger(n) ||
          (!radial && !Number.isInteger(m)) ||
          !Number.isInteger(copies) ||
          copies < 2 ||
          copies * a.length > 2000
        )
          throw Error("Use 2–2000 objects");
        const all = a.slice();
        for (let k = 1; k < copies; k++)
          for (const i of a) {
            const j = i.clone();
            if (radial) j.rotate((k * 360) / n, b.center.add(new P(0, m)));
            else
              j.translate(
                new P(
                  (k % n) * (b.width + gap),
                  Math.floor(k / n) * (b.height + gap),
                ),
              );
            all.push(j);
          }
        this.select(all);
        break;
      }
      case "Nest": {
        if (a.length < 2) throw Error("Select at least two separate parts");
        let x = gap,
          y = gap,
          row = 0;
        const plan = a
          .sort((i, j) => j.bounds.height - i.bounds.height)
          .map((i) => {
            if (x + i.bounds.width > this.machine.w - gap) {
              x = gap;
              y += row + gap;
              row = 0;
            }
            if (
              y + i.bounds.height > this.machine.h - gap ||
              i.bounds.width > this.machine.w - 2 * gap
            )
              throw Error("Selection will not fit on bed");
            const d = new P(x, y).subtract(i.bounds.topLeft);
            x += i.bounds.width + gap;
            row = Math.max(row, i.bounds.height);
            return d;
          });
        a.forEach((i, j) => i.translate(plan[j]));
        break;
      }
      default:
        throw Error("Command unavailable");
    }
    this.commit();
  }
  template(name: string, w = 100, h = 70, depth = 50, t = 3) {
    const center = new P(this.machine.w / 2, this.machine.h / 2),
      start = this.items.length;
    const add = (a: paper.Item, i = 2) => this.add(a, i),
      path = (pts: number[][], i = 2, closed = true) =>
        add(new paper.Path({ segments: pts, closed }), i);
    const box = (x, y, W, H, r = 0, i = 2) =>
      add(new paper.Path.Rectangle(new R(x, y, W, H), new paper.Size(r, r)), i);
    const circle = (x, y, r, i = 2) =>
      add(new paper.Path.Circle(new P(x, y), r), i);
    if (name === "North Ridge") {
      box(-166, -126, 332, 252, 26);
      box(-156, -116, 312, 232, 19, 1);
      for (const x of [-143, 143]) for (const y of [-103, 103]) circle(x, y, 4);
      const sun = circle(30, -48, 37, 1);
      for (let i = 0; i < 29; i++) {
        const d = new P(1, 0).rotate(186 + i * 6, new P(0, 0));
        path(
          [43, i % 2 ? 47 : 52].map((k) => [30 + d.x * k, -48 + d.y * k]),
          1,
          false,
        );
      }
      const peaks = [
        [-132, 26],
        [-87, -42],
        [-64, -21],
        [-28, -81],
        [19, -22],
        [49, -47],
        [121, 26],
      ];
      const firstPeak = path(peaks, 0);
      firstPeak.data.mountain = true;
      for (const q of [
        [
          [-122, 18],
          [-87, -38],
          [-94, -14],
          [-85, -17],
          [-101, 6],
        ],
        [
          [-80, 12],
          [-28, -77],
          [-37, -41],
          [-27, -50],
          [-40, -19],
          [-37, -23],
          [-60, 8],
          [-54, -10],
        ],
        [
          [-10, -48],
          [9, -25],
          [3, -24],
          [22, 12],
          [-5, -16],
          [2, -14],
        ],
        [
          [0, 15],
          [49, -43],
          [40, -22],
          [47, -25],
          [23, 4],
          [33, -13],
        ],
      ]) {
        const i = new paper.Path({ segments: q, closed: true });
        const mountain = this.items.find((k) => k.data.mountain) || firstPeak;
        const cut = (mountain as paper.PathItem).subtract(i);
        mountain.remove();
        i.remove();
        add(cut, 0);
        cut.data.mountain = true;
      }
      for (let j = 0; j < 8; j++) {
        const y = 32 + 4 * j;
        const x = 118 - 7 * j;
        path(
          [
            [-x, y],
            [-30 + j * 2, y],
          ],
          1,
          false,
        );
        path(
          [
            [26 - j, y],
            [x, y],
          ],
          1,
          false,
        );
        if (j % 2 === 0)
          path(
            [
              [-20, y],
              [15, y],
            ],
            1,
            false,
          );
      }
      for (const s of [-1, 1])
        for (const [x, H] of [
          [131, 77],
          [113, 54],
          [95, 33],
          [78, 21],
        ]) {
          const X = x * s,
            Y = 38,
            pts = [[X, Y - H]];
          for (const side of [1, -1]) {
            const a: number[][] = [];
            for (let k = 1; k < 6; k++)
              a.push(
                [X + side * H * (0.066 + 0.036 * k), Y - H + H * k * 0.176],
                [X + side * H * 0.038 * k, Y - H + H * k * 0.176 - H * 0.045],
              );
            a.push(
              [X + side * H * 0.035, Y - H * 0.12],
              [X + side * H * 0.035, Y],
            );
            pts.push(...(side === 1 ? a : a.reverse()));
          }
          path(pts, 0);
        }
      const title = this.text("NORTH RIDGE", "Oswald", 30, new P(0, 84), 3);
      this.style(title, this.ops[0]);
      for (const s of [-1, 1]) {
        path(
          [
            [119 * s, 84],
            [140 * s, 84],
          ],
          1,
          false,
        );
        path(
          [
            [123 * s, 89],
            [136 * s, 89],
          ],
          1,
          false,
        );
      }
    } else if (name === "Gear") {
      const count = Math.min(120, Math.max(6, Math.round(h))),
        pts: number[][] = [];
      for (let i = 0; i < count * 4; i++) {
        const r = i % 4 === 1 || i % 4 === 2 ? w / 2 : w * 0.43;
        pts.push([
          Math.cos((i * Math.PI) / 2 / count) * r,
          Math.sin((i * Math.PI) / 2 / count) * r,
        ]);
      }
      path(pts);
      circle(0, 0, w / 10);
    } else if (name === "Finger joint box") {
      if (t <= 0 || Math.min(w, h, depth) < t * 6)
        throw Error("Increase dimensions for this thickness");
      function face(x, y, W, H, pol: number[]) {
        const q: number[][] = [];
        const corners = [
          [x, y],
          [x + W, y],
          [x + W, y + H],
          [x, y + H],
        ];
        for (let j = 0; j < 4; j++) {
          const [a, b] = corners[j],
            [A, B] = corners[(j + 1) % 4],
            dx = A - a,
            dy = B - b,
            len = Math.hypot(dx, dy),
            num = Math.max(3, 2 * Math.floor(len / (6 * t)) + 1);
          for (let k = 0; k < num; k++) {
            const inset = ((k + pol[j]) % 2) * t;
            for (const u of [k, k + 1])
              q.push([
                a + (dx * u) / num - (dy * inset) / len,
                b + (dy * u) / num + (dx * inset) / len,
              ]);
          }
        }
        path(q);
      }
      for (let i = 0; i < 2; i++) {
        face(i * (w + 5), 0, w, h, [0, 0, 0, 0]);
        face(i * (w + 5), h + 5, w, depth, [1, 0, 1, 0]);
        face(i * (h + 5), h + depth + 10, h, depth, [1, 1, 1, 1]);
      }
    } else if (name === "Puzzle") {
      box(0, 0, w, h);
      for (let j = 1; j < 4; j++) {
        const l = new paper.Path();
        l.add(new P((w * j) / 4, 0));
        for (let k = 0; k < 3; k++) {
          const x = (w * j) / 4,
            y = (h * (k + 0.5)) / 3;
          l.lineTo(new P(x, y - 3));
          l.arcTo(new P(x + 5, y), new P(x, y + 3));
          l.lineTo(new P(x, ((k + 1) * h) / 3));
        }
        add(l);
      }
      for (let k = 1; k <= 2; k++)
        path(
          [
            [0, (k * h) / 3],
            [w, (k * h) / 3],
          ],
          2,
          false,
        );
    } else {
      box(0, 0, w, h, Math.min(h / 4, 6));
      if (name === "Keyring") circle(7, h / 2, 2.5);
      const label = this.text(
        name === "Keyring" ? "Studio" : "Your name",
        "Roboto Slab",
        Math.min(h * 0.35, w * 0.1),
        new P(w / 2 + (name === "Keyring" ? 4 : 0), h / 2),
      );
      this.style(label, this.ops[0]);
    }
    const items = this.items.slice(start),
      b = bounds(items)!;
    for (const i of items) i.translate(center.subtract(b.center));
    this.select([]);
    this.commit();
  }
}

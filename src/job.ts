import paper from "paper";
import { Editor, offset, poly, bounds } from "./editor";
import { Track, Point, Op, validOp, prohibited, machineKey, mm } from "./model";
const dist = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export function children(item: paper.Item): paper.Item[] {
  return item instanceof paper.Group ? item.children.flatMap(children) : [item];
}
export function outlines(i: paper.Item): paper.Path[] {
  if (i instanceof paper.Path) return [i];
  if (i instanceof paper.Shape) return [i.toPath(false)];
  return (i.children || []).flatMap(outlines);
}
function hatch(contours: Point[][], o: Op) {
  const a = (o.angle * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  const lines: Point[][] = [],
    edges: number[][] = [];
  let low = Infinity,
    high = -Infinity;
  for (const p of contours) {
    const q = p.map(([x, y]) => [x * c + y * s, -x * s + y * c]);
    for (let i = 1; i < q.length; i++) {
      const [x, y] = q[i - 1],
        [u, v] = q[i];
      if (y === v) continue;
      edges.push([x, y, u, v]);
      low = Math.min(low, y, v);
      high = Math.max(high, y, v);
    }
  }
  const pt = (x, y): Point => [mm(x * c - y * s), mm(x * s + y * c)];
  if (((high - low) / o.interval) * edges.length > 2e8)
    throw Error("Simplify the outline or increase the line interval");
  let k = 0;
  for (let y = low + o.interval / 2; y < high; y += o.interval) {
    const hits: number[] = [];
    for (const [x, j, u, v] of edges)
      if (j <= y !== v <= y) hits.push(x + ((y - j) * (u - x)) / (v - j));
    hits.sort((a, b) => a - b);
    if (o.bidir && k++ % 2) hits.reverse();
    for (let i = 1; i < hits.length; i += 2)
      lines.push([pt(hits[i - 1], y), pt(hits[i], y)]);
    if (lines.length > 300000) throw Error("Too many scan lines");
  }
  return lines;
}
function raster(i: paper.Raster, o: Op) {
  if (!i.loaded) throw Error("Image still loading");
  const r = i.bounds,
    cn = document.createElement("canvas"),
    w = Math.max(1, Math.ceil(r.width / o.interval)),
    h = Math.max(1, Math.ceil(r.height / o.interval));
  if (w * h > 16e6)
    throw Error("Increase the image interval or reduce its size");
  cn.width = w;
  cn.height = h;
  const g = cn.getContext("2d")!;
  g.fillStyle = "white";
  g.fillRect(0, 0, w, h);
  g.scale(w / r.width, h / r.height);
  g.translate(-r.x, -r.y);
  const m = i.globalMatrix;
  g.transform(m.a, m.b, m.c, m.d, m.tx, m.ty);
  g.drawImage(i.canvas, -i.width / 2, -i.height / 2);
  const pixels = g.getImageData(0, 0, w, h).data,
    out: Point[][] = [];
  for (let j = 0; j < h; j++) {
    let from = -1;
    const y = r.y + ((j + 0.5) * r.height) / h,
      row: Point[][] = [];
    for (let x = 0; x <= w; x++) {
      const k = (w * j + x) * 4;
      const on =
        x < w &&
        pixels[k] * 0.299 + pixels[k + 1] * 0.587 + pixels[k + 2] * 0.114 < 128;
      if (on && from === -1) from = x;
      if (!on && from !== -1) {
        row.push([
          [r.x + (from * r.width) / w, y],
          [r.x + (x * r.width) / w, y],
        ]);
        from = -1;
      }
    }
    if (o.bidir && j % 2) row.reverse().forEach((q) => q.reverse());
    for (const q of row) out.push(q);
    if (out.length > 300000)
      throw Error("Too many image runs. Reduce the image size.");
  }
  return out;
}
export function plan(e: Editor) {
  const tracks: Track[] = [],
    warnings = new Set<string>(),
    errors = new Set<string>(),
    seen = new Set<string>(),
    machine = e.machine;
  let length = 0,
    travel = 0,
    duration = 0,
    prev: Point | undefined,
    count = 0,
    approx = false;
  const content = e.items.filter(
    (i) =>
      i.visible && e.ops.some((o) => o.id === i.data.op && o.kind !== "Guide"),
  );
  const b = bounds(content);
  if (!b) errors.add("No artwork on output layers");
  if (!machine.confirmed || !machine.watts)
    errors.add(
      "Confirm the ZING dimensions, power and origin in Machine setup",
    );
  if (
    !e.mat.approved ||
    prohibited(e.mat) ||
    e.mat.machine !== machineKey(machine)
  )
    errors.add("Material needs verification for this machine");
  if (b && (b.width > e.mat.sw || b.height > e.mat.sh))
    errors.add("Design is larger than the selected sheet");
  for (const o of e.ops) {
    const items = content.filter((i) => i.data.op === o.id).flatMap(children);
    if (!o.visible || o.kind === "Guide" || !items.length) continue;
    if (!validOp(o)) {
      errors.add("Check speed, power, passes and interval for " + o.name);
      approx = true;
    }
    const step = { ...o, interval: Math.max(0.025, o.interval || 0.2) };
    const paths: Point[][] = [];
    for (const item of items) {
      if (item instanceof paper.Raster) {
        if (o.kind !== "Engrave") {
          errors.add("Trace images before cutting or scoring");
          continue;
        }
        if (o.angle) errors.add("Bitmap runs require a scan angle of zero");
        for (const line of raster(item, step)) paths.push(line);
        continue;
      }
      const ps = outlines(item);
      const closed: Point[][] = [];
      for (const i of ps) {
        const pts = poly(i);
        if (pts.length < 2) {
          warnings.add("Empty paths omitted");
          continue;
        }
        const key = JSON.stringify(pts);
        if (seen.has(key) || seen.has(JSON.stringify([...pts].reverse())))
          errors.add(
            "Duplicate paths detected. Remove overlaps before output.",
          );
        seen.add(key);
        if (!i.closed) {
          if (o.kind === "Cut") warnings.add("Open cut paths will leave gaps");
          if (o.kind === "Engrave")
            warnings.add("Open engravings follow the line");
          paths.push(pts);
        } else closed.push(pts);
      }
      const fills =
        o.kind === "Engrave"
          ? hatch(closed, step)
          : o.kerf
            ? offset(closed, o.kerf / 2)
            : closed;
      if (closed.length && !fills.length)
        errors.add("An offset or interval removed a shape");
      for (const q of fills) paths.push(q);
    }
    if (o.kind === "Cut") paths.sort((a, b) => area(a) - area(b));
    for (let n = 0; n < Math.max(1, Math.min(100, o.passes || 1)); n++)
      for (const points of paths) {
        if ((count += points.length) > 1e6)
          throw Error("More than one million path points. Split the project.");
        let total = 0;
        if (prev) travel += dist(prev, points[0]);
        for (let i = 0; i < points.length; i++) {
          const [x, y] = points[i];
          if (
            !isFinite(x + y) ||
            x < 0 ||
            y < 0 ||
            x > machine.w ||
            y > machine.h
          )
            errors.add("Geometry extends beyond the working area");
          if (i) total += dist(points[i - 1], points[i]);
        }
        if (total === 0) continue;
        prev = points.at(-1);
        length += total;
        duration +=
          total / (o.speed > 0 ? o.speed : o.kind === "Cut" ? 20 : 150);
        tracks.push({ points, op: o });
      }
  }
  if (!tracks.length) errors.add("No toolpaths");
  return {
    tracks,
    warnings: [...warnings],
    errors: [...errors],
    length,
    travel,
    duration: duration + travel / 250,
    approx,
    b,
    cost: b ? (b.area / (e.mat.sw * e.mat.sh)) * e.mat.cost : 0,
  };
}
const area = (a: Point[]) =>
  Math.abs(
    a.reduce(
      (n, [x, y], i) => (i ? n + x * a[i - 1][1] - y * a[i - 1][0] : n),
      0,
    ),
  );
export type Job = ReturnType<typeof plan>;
export function drawJob(
  canvas: HTMLCanvasElement,
  job: Job,
  e: Editor,
  f: number,
  showTravel: boolean,
  finish: boolean,
) {
  const g = canvas.getContext("2d")!,
    { w, h } = e.machine,
    scale = Math.min(canvas.width / w, canvas.height / h);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = finish ? "#e5c18f" : "#fbfcfa";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.scale(scale, scale);
  let left = (job.length + job.travel) * f,
    prev: Point | undefined,
    end: Point | undefined;
  for (const t of job.tracks) {
    const pts = t.points;
    if (prev) {
      left -= dist(prev, pts[0]);
      if (left < -0.001) break;
      if (showTravel) {
        g.strokeStyle = "#7d8e9d66";
        g.lineWidth = 1 / scale;
        g.beginPath();
        g.moveTo(...prev);
        g.lineTo(...pts[0]);
        g.stroke();
      }
    }
    g.lineWidth =
      finish && t.op.kind === "Engrave"
        ? Math.max(0.3, t.op.interval)
        : 1.6 / scale;
    g.strokeStyle = finish
      ? t.op.kind === "Cut"
        ? "#281b10"
        : "#754831"
      : t.op.color;
    g.beginPath();
    g.moveTo(...pts[0]);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1],
        b = pts[i],
        d = dist(a, b),
        k = Math.min(1, left / (d || 1));
      end = [a[0] + k * (b[0] - a[0]), a[1] + k * (b[1] - a[1])];
      g.lineTo(...end);
      left -= d;
      if (left < 0) break;
    }
    g.stroke();
    if (left < 0) break;
    prev = pts.at(-1);
  }
  if (end && f < 1) {
    g.beginPath();
    g.arc(...end, 7 / scale, 0, Math.PI * 2);
    g.fillStyle = "#ed5521";
    g.fill();
  }
}

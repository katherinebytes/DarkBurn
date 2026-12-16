import { invoke } from "@tauri-apps/api/core";
import paper from "paper";
import DOMPurify from "dompurify";
import { gunzipSync, strFromU8 } from "fflate";
import { Editor, bounds, fonts, poly } from "./editor";
import { children, outlines } from "./job";
import {
  id,
  Material,
  mats,
  mm,
  operation,
  output,
  Point,
  unpack,
} from "./model";
const P = paper.Point;
function number(s: string) {
  if (!s) return 0;
  const n = parseFloat(s);
  return (
    n *
    ({ in: 25.4, cm: 10, mm: 1, pt: 25.4 / 72, px: 25.4 / 96 }[
      s.replace(/[\d.+-]/g, "")
    ] || 25.4 / 96)
  );
}
export function svg(source: string, e: Editor, warn: string[], unit = false) {
  const clean = DOMPurify.sanitize(source, {
    USE_PROFILES: { svg: true },
    FORBID_TAGS: [
      "script",
      "foreignObject",
      "style",
      "animate",
      "set",
      "animateTransform",
      "image",
    ],
  });
  const doc = new DOMParser().parseFromString(clean, "image/svg+xml"),
    root = doc.documentElement;
  if (root.localName !== "svg") throw Error("Invalid SVG");
  if (/<(image|style|mask|pattern|clipPath|filter|use)\b/i.test(source))
    warn.push(
      "Check fills, clipping, styles and referenced artwork. Embedded SVG images are omitted.",
    );
  for (const a of root.querySelectorAll("*")) {
    for (const attr of Array.from(a.attributes))
      if (/href$|^on|^style/i.test(attr.name) || /url\s*\(/i.test(attr.value))
        a.removeAttribute(attr.name);
  }
  const vb = root
      .getAttribute("viewBox")
      ?.trim()
      .split(/[\s,]+/)
      .map(Number),
    width = root.getAttribute("width") || "",
    height = root.getAttribute("height") || "";
  const scale = unit
    ? 1
    : vb?.[2] && width && !width.includes("%")
      ? number(width) / vb[2]
      : 25.4 / 96;
  for (const k of ["width", "height", "viewBox", "x", "y"])
    root.removeAttribute(k);
  const group = paper.project.importSVG(root as unknown as SVGElement, {
    expandShapes: true,
    insert: true,
    applyMatrix: true,
  });
  if (!group) throw Error("No readable SVG geometry");
  group.scale(scale, new P(0, 0));
  const all = children(group);
  for (const i of all) {
    if (i instanceof paper.PointText) {
      warn.push(
        "Editable text converted with the bundled Roboto font. Check the result.",
      );
      const r = i.bounds.clone();
      if (i.content.trim()) {
        const text = e.text(
          i.content,
          "Roboto",
          Math.max(1, r.height * 0.7),
          r.center,
        );
        text.fitBounds(r);
        i.remove();
      }
      continue;
    }
    if (i instanceof paper.PathItem) {
      if (i.clipMask) {
        i.remove();
        continue;
      }
      const fill = i.fillColor && i.fillColor.alpha > 0;
      const op =
        e.ops.find((o) => o.kind === (fill ? "Engrave" : "Cut")) || e.op;
      e.style(i, op);
      e.layer.addChild(i);
    }
  }
  if (!all.includes(group)) group.remove();
}
async function bitmap(c: HTMLCanvasElement, e: Editor, width: number) {
  if (!c.width || !c.height) throw Error("Empty image");
  const r = new paper.Raster({
    source: c.toDataURL("image/png"),
    insert: true,
  });
  await new Promise<void>((ok, no) => {
    if (r.loaded) ok();
    else {
      r.onLoad = () => ok();
      r.onError = () => no(Error("Unable to embed image"));
    }
  });
  r.scale(width / r.width);
  e.style(r, e.ops.find((o) => o.kind === "Engrave") || e.op);
}
async function image(file: File, e: Editor, ext: string) {
  const c = document.createElement("canvas"),
    g = c.getContext("2d")!;
  if (ext === "psd") {
    const { readPsd } = await import("ag-psd");
    const psd = readPsd(await file.arrayBuffer(), { skipLayerImageData: true });
    if (!psd.canvas) throw Error("Save PSD with a composite preview");
    return bitmap(psd.canvas, e, (psd.width * 25.4) / 96);
  }
  if (["tif", "tiff"].includes(ext)) {
    const u = (await import("utif")).default,
      b = await file.arrayBuffer(),
      d = u.decode(b)[0];
    u.decodeImage(b, d);
    c.width = d.width;
    c.height = d.height;
    g.putImageData(
      new ImageData(new Uint8ClampedArray(u.toRGBA8(d)), c.width, c.height),
      0,
      0,
    );
  } else {
    const im = new Image(),
      blob = ["heic", "heif"].includes(ext)
        ? await (
            await import("heic-to/csp")
          ).heicTo({ blob: file, type: "image/png" })
        : file;
    im.src = URL.createObjectURL(blob);
    try {
      await im.decode();
      if (im.width * im.height > 40e6)
        throw Error("Image exceeds 40 megapixels");
      c.width = im.width;
      c.height = im.height;
      g.drawImage(im, 0, 0);
    } finally {
      URL.revokeObjectURL(im.src);
    }
  }
  await bitmap(c, e, (c.width * 25.4) / 96);
}
export function editImage(e: Editor, action: string, value = 128) {
  const i = e.sel[0];
  if (!(i instanceof paper.Raster)) throw Error("Select a bitmap");
  const c = i.canvas,
    g = c.getContext("2d")!,
    pix = g.getImageData(0, 0, c.width, c.height),
    d = pix.data;
  if (action === "Trace") {
    return import("imagetracerjs").then(({ default: t }) => {
      const at = e.items.length;
      svg(
        t.imagedataToSVG(pix, {
          numberofcolors: 2,
          ltres: 1,
          qtres: 1,
          pathomit: 8,
        }),
        e,
        [],
        true,
      );
      const shapes = e.items.slice(at);
      const largest = shapes.sort((a, b) => b.bounds.area - a.bounds.area)[0];
      if (largest?.bounds.area >= c.width * c.height * 0.98) largest.remove();
      const group = e.add(new paper.Group(shapes.filter((x) => x.parent)));
      group.bounds = i.bounds.clone();
      i.remove();
      e.select([group]);
      e.commit();
    });
  }
  if (action === "Crop") {
    const cut = Math.min(0.44, value / 100),
      r = new paper.Rectangle(
        c.width * cut,
        c.height * cut,
        c.width * (1 - 2 * cut),
        c.height * (1 - 2 * cut),
      );
    const sub = i.getSubRaster(r);
    e.style(
      sub,
      e.ops.find((o) => o.id === i.data.op),
    );
    i.remove();
    e.select([sub]);
    e.commit();
    return;
  }
  const w = c.width;
  for (let j = 0; j < d.length; j += 4) {
    const lum = d[j] * 0.299 + d[j + 1] * 0.587 + d[j + 2] * 0.114;
    if (action === "Remove white") {
      if (lum >= value) d[j + 3] = 0;
      continue;
    }
    const v =
      action === "Invert"
        ? 255 - lum
        : action === "Greyscale"
          ? lum
          : lum > value
            ? 255
            : 0;
    if (action === "Dither") {
      const err = (lum - v) / 16;
      for (const [offset, k] of [
        [1, 7],
        [w - 1, 3],
        [w, 5],
        [w + 1, 1],
      ])
        for (let a = 0; a < 3; a++) d[j + offset * 4 + a] += err * k;
    }
    d[j] = d[j + 1] = d[j + 2] = v;
  }
  i.setImageData(pix);
  e.commit();
}
function line(e: Editor, pts: Point[], closed = false) {
  if (pts.length > 1) e.add(new paper.Path({ segments: pts, closed }));
}
async function dxf(src: string, e: Editor, warn: string[]) {
  const Parser = (await import("dxf-parser")).default,
    d = new Parser().parseSync(src);
  if (!d) throw Error("Invalid DXF");
  const unit = Number(d.header?.$INSUNITS),
    scale = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 }[unit] || 1;
  if (!unit) warn.push("Unitless DXF interpreted in millimetres");
  const pt = (p: any): Point => [p.x * scale, -p.y * scale];
  for (const a of d.entities as any[]) {
    const v = a.vertices;
    if (v && ["LINE", "POLYLINE", "LWPOLYLINE"].includes(a.type)) {
      if (v.some((x) => x.bulge))
        warn.push("Polyline bulges imported as straight chords");
      line(e, v.map(pt), a.shape);
    } else if (a.type === "CIRCLE")
      e.add(new paper.Path.Circle(new P(...pt(a.center)), a.radius * scale));
    else if (a.type === "ARC") {
      const start = a.startAngle,
        end = a.endAngle + (a.endAngle < start ? Math.PI * 2 : 0),
        point = (t) =>
          new P(...pt(a.center)).add(
            new P(Math.cos(t), -Math.sin(t)).multiply(a.radius * scale),
          );
      e.add(
        new paper.Path.Arc(point(start), point((start + end) / 2), point(end)),
      );
    } else if (a.type === "SPLINE") {
      const p = new paper.Path({
        segments: (a.fitPoints || a.controlPoints).map(pt),
      });
      p.smooth();
      e.add(p);
      warn.push("Splines approximated");
    } else warn.push("Skipped DXF entity " + a.type);
  }
}
function plotter(src: string, e: Editor, hpgl: boolean, warn: string[]) {
  let x = 0,
    y = 0,
    scale = hpgl ? 0.025 : 1,
    down = false,
    abs = true;
  const go = (u, v) => {
    if (!abs) {
      u += x;
      v += y;
    }
    if (down)
      line(e, [
        [x, -y],
        [u, -v],
      ]);
    x = u;
    y = v;
  };
  for (const s of src.toUpperCase().split(hpgl ? ";" : /\r?\n/)) {
    if (hpgl) {
      const cmd = s.trim().slice(0, 2);
      if (cmd === "PA" || cmd === "PR") abs = cmd === "PA";
      if (cmd === "PD" || cmd === "PU") down = cmd === "PD";
      if (!["PU", "PD", "PA", "PR"].includes(cmd)) continue;
      const nums = s.trim().slice(2).trim().split(/[ ,]+/).map(Number);
      for (let j = 1; j < nums.length; j += 2)
        go(nums[j - 1] * scale, nums[j] * scale);
    } else {
      const g = s.match(/G0*(\d+)/)?.[1];
      if (g === "20") scale = 25.4;
      if (g === "21") scale = 1;
      if (g === "90" || g === "91") abs = g === "90";
      if (g === "2" || g === "3")
        throw Error("G-code arcs require conversion to a vector format");
      if (g === "0" || g === "1") down = g === "1";
      const a = s.match(/X([+\-.\d]+)/),
        b = s.match(/Y([+\-.\d]+)/);
      if (a || b)
        go(a ? +a[1] * scale : abs ? x : 0, b ? +b[1] * scale : abs ? y : 0);
    }
  }
  warn.push("Linear geometry only. Machine commands and settings ignored.");
}
function readRD(data: Uint8Array, e: Editor) {
  const b = data.map((n) => {
    const v = (n - 1) ^ 136;
    return (v & 126) | ((v & 1) << 7) | ((v & 128) >> 7);
  });
  let x = 0,
    y = 0,
    pts: Point[] = [];
  const val = (j, n) => {
    let s = 0;
    for (let k = 0; k < n; k++) s = s * 128 + b[j + k];
    if (n === 2 && s > 8191) s -= 16384;
    return s / 1000;
  };
  for (let j = 0; j < b.length;) {
    const k = b[j++],
      type = k & 0xdf;
    if (![136, 137, 138, 139].includes(type)) continue;
    if (k === type) {
      line(e, pts);
      pts = [];
    }
    if (type === 136) {
      x = val(j, 5);
      y = val(j + 5, 5);
      j += 10;
    } else {
      if (type !== 139) {
        x += val(j, 2);
        j += 2;
      }
      if (type !== 138) {
        y += val(j, 2);
        j += 2;
      }
    }
    pts.push([x, y]);
  }
  line(e, pts);
}
export function library(xml: string): Material[] {
  const root = new DOMParser().parseFromString(xml, "application/xml"),
    out: Material[] = [];
  for (const m of root.querySelectorAll("Material")) {
    for (const entry of m.querySelectorAll("Entry")) {
      const ops = Array.from(entry.querySelectorAll("CutSetting")).map(
        (s, j) => {
          const v = (k) =>
            Number(s.querySelector(k)?.getAttribute("Value") || 0);
          const o = operation(
            s.getAttribute("type") === "Cut" ? "Cut" : "Engrave",
            j,
          );
          return {
            ...o,
            speed: v("speed"),
            power: v("maxPower"),
            min: v("minPower"),
            passes: v("numPasses") || 1,
            interval: v("interval") || 0.2,
          };
        },
      );
      out.push({
        ...mats[0],
        id: id(),
        name: m.getAttribute("name") || "Imported",
        thickness: Number(entry.getAttribute("Thickness") || 0),
        finish: entry.getAttribute("Desc") || "",
        ops,
        approved: false,
      });
    }
  }
  if (!out.length) throw Error("No compatible library entries");
  return out;
}
export async function artwork(
  file: File,
  e: Editor,
  page = 1,
  vectors = false,
) {
  if (file.size > 100e6) throw Error("File exceeds the 100 MB import limit");
  const ext = file.name.toLowerCase().split(".").pop()!,
    old = e.items.slice(),
    warn: string[] = [];
  try {
    switch (ext) {
      case "svg":
      case "svgz":
        svg(
          ext === "svg"
            ? await file.text()
            : strFromU8(gunzipSync(new Uint8Array(await file.arrayBuffer()))),
          e,
          warn,
        );
        break;
      case "lbrn":
      case "lbrn2":
      case "lbt": {
        const lb = await import("lbrnts");
        const d = lb.LightBurnProject.parse(await file.text());
        svg(lb.generateLightBurnSvg(d, { margin: 0 }), e, warn, true);
        warn.push(
          "Review mirrored axes, text and unsupported shapes. Reassign operations locally.",
        );
        break;
      }
      case "cdr":
      case "wmf":
      case "emf":
      case "eps":
      case "ps":
      case "dwg": {
        if (file.size > 32e6)
          throw Error("Local converter input limit is 32 MB");
        const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
        const data = new TextDecoder().decode(
          await invoke<ArrayBuffer>("convert_design", {
            extension: ext,
            bytes,
          }),
        );
        if (ext === "dwg") await dxf(data, e, warn);
        else svg(data, e, warn);
        warn.push(
          "Converted by a locally installed application. Check dimensions, fonts and layers.",
        );
        break;
      }
      case "dxf":
        await dxf(await file.text(), e, warn);
        break;
      case "nc":
      case "gc":
      case "gcode":
      case "hpgl":
      case "plt":
        plotter(await file.text(), e, ["hpgl", "plt"].includes(ext), warn);
        break;
      case "rd":
        readRD(new Uint8Array(await file.arrayBuffer()), e);
        warn.push(
          "Extracted Ruida vector moves only. Verify orientation and dimensions.",
        );
        break;
      case "gbr":
      case "ger":
      case "gtl":
      case "gbl":
      case "drl":
      case "xln":
      case "exc":
      case "gto":
      case "gbo":
      case "gts":
      case "gbs":
        await circuit(file, e);
        warn.push(
          "PCB layer rendered to an image. Confirm units and polarity.",
        );
        break;
      case "pdf":
      case "ai": {
        const pdf = await import("pdfjs-dist"),
          worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
        pdf.GlobalWorkerOptions.workerSrc = worker.default;
        const task = pdf.getDocument({
          data: new Uint8Array(await file.arrayBuffer()),
          useSystemFonts: true,
        });
        const doc = await task.promise;
        const pg = await doc.getPage(page),
          view = pg.getViewport({ scale: 1 }),
          viewport = pg.getViewport({
            scale: Math.min(3, 4200 / Math.max(view.width, view.height)),
          }),
          c = document.createElement("canvas");
        if (vectors) {
          await vectorPage(pg, pdf.OPS, e);
          warn.push(
            "Paths only. Text, clipping, masks and image content are excluded. Inspect the result or import the rendered page instead.",
          );
          await task.destroy();
          break;
        }
        c.width = viewport.width;
        c.height = viewport.height;
        await pg.render({ canvas: c, viewport }).promise;
        await bitmap(c, e, (view.width * 25.4) / 72);
        warn.push(
          "Page " +
            page +
            " of " +
            doc.numPages +
            " imported as an image. Trace for cutting.",
        );
        await task.destroy();
        break;
      }
      case "png":
      case "bmp":
      case "jpg":
      case "jpeg":
      case "webp":
      case "gif":
      case "avif":
      case "tiff":
      case "tif":
      case "heic":
      case "heif":
      case "psd":
        await image(file, e, ext);
        warn.push(
          "Image at 96 dpi. Check size. Only the first frame or composite is used.",
        );
        break;
      case "stl":
      case "obj":
      case "3mf":
      case "ply":
      case "stp":
      case "step":
      case "iges":
      case "igs":
        await (await import("./mesh")).projectMesh(file, e, ext);
        warn.push(
          "Top silhouette in millimetres. Confirm units and projection.",
        );
        break;
      default:
        throw Error(
          "Export " +
            ext.toUpperCase() +
            " locally to SVG, PDF or DXF first. For DWG use ODA File Converter. For CDR use CorelDRAW or LibreOffice Draw.",
        );
    }
    const added = e.items.filter((i) => !old.includes(i));
    const b = bounds(added);
    if (!b || !Number.isFinite(b.area) || b.width + b.height < 0.001)
      throw Error("No usable artwork found in this file");
    for (const i of added)
      i.translate(new P(e.machine.w / 2, e.machine.h / 2).subtract(b.center));
    if (b.width > e.machine.w || b.height > e.machine.h)
      warn.push("Artwork exceeds the bed. Scale it before output.");
    return {
      added,
      warn: [...new Set(warn)],
      width: mm(b.width),
      height: mm(b.height),
    };
  } catch (err) {
    e.items
      .slice()
      .filter((i) => !old.includes(i))
      .forEach((i) => i.remove());
    throw err;
  }
}
export async function exportFile(e: Editor, kind: string) {
  if (kind === "dxf") {
    const pairs = [
      "0",
      "SECTION",
      "2",
      "HEADER",
      "9",
      "$INSUNITS",
      "70",
      "4",
      "0",
      "ENDSEC",
      "0",
      "SECTION",
      "2",
      "ENTITIES",
    ];
    for (const i of e.items.filter((i) => i.visible))
      for (const path of outlines(i)) {
        const a = poly(path);
        for (let j = 1; j < a.length; j++)
          pairs.push(
            "0",
            "LINE",
            "8",
            e.ops.find((o) => o.id === i.data.op)?.name || "0",
            "10",
            String(a[j - 1][0]),
            "20",
            String(-a[j - 1][1]),
            "11",
            String(a[j][0]),
            "21",
            String(-a[j][1]),
          );
      }
    if (pairs.length === 14) throw Error("DXF needs vector artwork");
    return output(
      e.title + ".dxf",
      [...pairs, "0", "ENDSEC", "0", "EOF", ""].join("\r\n"),
    );
  }
  const { w, h } = e.machine,
    root = e.layer.exportSVG({
      asString: false,
      bounds: "content",
      precision: 5,
    }) as SVGElement;
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' +
    w +
    'mm" height="' +
    h +
    'mm" viewBox="0 0 ' +
    w +
    " " +
    h +
    '">' +
    new XMLSerializer().serializeToString(root) +
    "</svg>";
  if (kind === "svg") return output(e.title + ".svg", svg);
  if (kind === "pdf") {
    const { jsPDF } = await import("jspdf");
    await import("svg2pdf.js");
    const pdf = new jsPDF({
      format: [w, h],
      unit: "mm",
      orientation: w > h ? "landscape" : "portrait",
    });
    await pdf.svg(
      new DOMParser().parseFromString(svg, "image/svg+xml")
        .documentElement as any,
      { width: w, height: h },
    );
    return output(e.title + ".pdf", new Uint8Array(pdf.output("arraybuffer")));
  }
  const c = document.createElement("canvas");
  c.width = w * 3;
  c.height = h * 3;
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await img.decode();
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return output(
    e.title + ".png",
    new Uint8Array(
      await (
        await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!)))
      ).arrayBuffer(),
    ),
  );
}

async function circuit(file: File, e: Editor) {
  if (!(window as any).gerberToSvg) {
    const url = (await import("gerber-to-svg/dist/gerber-to-svg.min.js?url"))
      .default;
    await new Promise<void>((ok, no) => {
      const tag = document.createElement("script");
      tag.src = url;
      tag.onload = () => ok();
      tag.onerror = () => no(Error("PCB reader unavailable"));
      document.head.appendChild(tag);
    });
  }
  const source = await file.text();
  const svg = await new Promise<string>((resolve, reject) =>
    (window as any).gerberToSvg(source, {}, (err, text) =>
      err ? reject(err) : resolve(text),
    ),
  );
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml"),
    root = doc.documentElement;
  const w = number(root.getAttribute("width") || ""),
    h = number(root.getAttribute("height") || "");
  if (!(w > 0 && h > 0)) throw Error("PCB file has no dimensions");
  const k = Math.min(15, 4000 / Math.max(w, h)),
    c = document.createElement("canvas");
  c.width = Math.ceil(w * k);
  c.height = Math.ceil(h * k);
  root.setAttribute("width", String(c.width));
  root.setAttribute("height", String(c.height));
  const img = new Image();
  img.src =
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(new XMLSerializer().serializeToString(root));
  await img.decode();
  c.getContext("2d")!.drawImage(img, 0, 0);
  await bitmap(c, e, w);
}
async function vectorPage(pg: any, OPS: any, e: Editor) {
  const ops = await pg.getOperatorList(),
    stack: DOMMatrix[] = [];
  let transform = new DOMMatrix(pg.getViewport({ scale: 25.4 / 72 }).transform);
  for (let i = 0; i < ops.fnArray.length; i++) {
    const code = ops.fnArray[i],
      args = ops.argsArray[i];
    if (code === OPS.save) stack.push(transform);
    else if (code === OPS.restore) transform = stack.pop() || transform;
    else if (code === OPS.transform)
      transform = transform.multiply(new DOMMatrix(args));
    else if (code === OPS.paintFormXObjectBegin) {
      stack.push(transform);
      if (args[0]) transform = transform.multiply(new DOMMatrix(args[0]));
    } else if (code === OPS.paintFormXObjectEnd)
      transform = stack.pop() || transform;
    else if (code === OPS.constructPath) {
      const [paint, parts] = args;
      if (paint === OPS.endPath || !parts?.[0]) continue;
      const stream = parts[0];
      let d = "";
      for (let j = 0; j < stream.length;) {
        const k = stream[j++],
          n = [2, 2, 6, 4, 0][k];
        if (n === undefined) throw Error("Unknown vector command");
        d += "MLCQZ"[k] + Array.from(stream.slice(j, j + n)).join(" ");
        j += n;
      }
      if (!d) continue;
      const shape = new paper.CompoundPath(d);
      const { a, b, c, d: sy, e: x, f: y } = transform;
      shape.transform(new paper.Matrix(a, b, c, sy, x, y));
      const cut = paint === OPS.stroke || paint === OPS.closeStroke;
      e.style(
        shape,
        e.ops.find((o) => o.kind === (cut ? "Cut" : "Engrave")) || e.op,
      );
    }
  }
}

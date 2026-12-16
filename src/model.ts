import { invoke, isTauri } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readFile, writeFile } from "@tauri-apps/plugin-fs";
import { strToU8, strFromU8, zipSync, unzipSync } from "fflate";
export const desktop = isTauri();
export const id = () =>
  crypto.randomUUID?.() ||
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
export const mm = (n: number) => +n.toFixed(3);
export const time = (n: number) =>
  [
    Math.floor(Math.ceil(n) / 3600),
    Math.floor(Math.ceil(n) / 60) % 60,
    Math.ceil(n) % 60,
  ]
    .map((v) => ("0" + v).slice(-2))
    .join(":");
export type Kind = "Cut" | "Score" | "Engrave" | "Guide";
export type Op = {
  id: string;
  name: string;
  kind: Kind;
  color: string;
  visible: boolean;
  locked: boolean;
  speed: number;
  power: number;
  min: number;
  passes: number;
  interval: number;
  air: boolean;
  kerf: number;
  angle: number;
  bidir: boolean;
};
export const colors = [
  "#cb5f24",
  "#296bb9",
  "#27353d",
  "#339673",
  "#9658be",
  "#c4476b",
  "#00899b",
  "#735b41",
];
export const operation = (kind: Kind, i: number): Op => ({
  id: id(),
  kind,
  name: kind,
  color: colors[i % colors.length],
  visible: true,
  locked: false,
  speed: 0,
  power: 0,
  min: 0,
  passes: 1,
  interval: 0.2,
  air: true,
  kerf: 0,
  angle: 0,
  bidir: true,
});
export type Material = {
  id: string;
  name: string;
  thickness: number;
  brand: string;
  finish: string;
  notes: string;
  safety: string;
  approved: boolean;
  cost: number;
  qty: number;
  fav: boolean;
  sw: number;
  sh: number;
  photo: string;
  ops: Op[];
  version: number;
  machine: string;
  offcuts: string;
  results: string;
};
export const mats = [
  "Birch plywood",
  "Cast acrylic",
  "Mountboard",
  "Balsa wood",
  "Laser grade MDF",
  "Cork",
  "Paper",
  "Anodised aluminium",
].map((name, i): Material => ({
  id: id(),
  name,
  brand: "",
  thickness: [3, 3, 1.5, 2, 3, 2, 0.2, 1][i],
  finish: "",
  notes: i === 7 ? "Surface marking only." : "",
  safety:
    "Verify composition, adhesives and coatings against the supplier safety sheet before use.",
  approved: false,
  cost: 0,
  qty: 0,
  fav: false,
  sw: 600,
  sh: 400,
  photo: "",
  ops: [],
  version: 1,
  machine: "",
  offcuts: "",
  results: "",
}));
export type Machine = {
  name: string;
  w: number;
  h: number;
  watts: number;
  origin: string;
  confirmed: boolean;
};
export const initial: Machine = {
  name: "Z6040",
  w: 600,
  h: 400,
  watts: 0,
  origin: "Upper right",
  confirmed: false,
};
export type Doc = {
  version: 1;
  title: string;
  drawing: string;
  ops: Op[];
  material: Material;
  machine: Machine;
  preview: string;
};
export type Point = [number, number];
export type Track = { points: Point[]; op: Op };
export function pack(doc: Doc) {
  return zipSync(
    { "project.json": strToU8(JSON.stringify(doc)) },
    { level: 5 },
  );
}
export function unpack(bytes: Uint8Array) {
  const json = unzipSync(bytes, {
    filter: (f) => f.name === "project.json" && f.originalSize < 100e6,
  })["project.json"];
  if (!json) throw Error("Missing or oversized project");
  const d = JSON.parse(strFromU8(json));
  if (
    d.version !== 1 ||
    !Array.isArray(d.ops) ||
    !d.ops.length ||
    !d.material ||
    typeof d.drawing !== "string" ||
    !d.machine
  )
    throw Error("Unsupported project version");
  if (
    !d.ops.every(
      (o) =>
        /^#[a-f0-9]{6}$/i.test(o.color) &&
        ["Cut", "Score", "Engrave", "Guide"].includes(o.kind),
    )
  )
    throw Error("Invalid operation");
  return d as Doc;
}
export const get = async <T>(key: string, def: T): Promise<T> => {
  const val = desktop
    ? await invoke<string | null>("load", { key })
    : localStorage.getItem(key);
  return val ? JSON.parse(val) : def;
};
let writes = Promise.resolve();
export function put(key: string, data: unknown) {
  const value = JSON.stringify(data);
  writes = writes
    .catch(() => {})
    .then(async () => {
      if (desktop) await invoke("store", { key, value });
      else localStorage.setItem(key, value);
    });
  return writes;
}
export async function output(name: string, bytes: string | Uint8Array) {
  const b = typeof bytes === "string" ? strToU8(bytes) : bytes;
  if (desktop) {
    const path = await save({
      defaultPath: name.replace(/[\\/:*?"<>|]/g, "_"),
      filters: [{ name: "DarkBurn", extensions: [name.split(".").pop()!] }],
    });
    if (!path) return false;
    await writeFile(path, b);
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([b as BlobPart]));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  return true;
}
export async function pick(): Promise<File | null> {
  if (desktop) {
    const path = await open();
    return path
      ? new File(
          [(await readFile(path)) as BlobPart],
          path.split(/[/\\]/).pop()!,
        )
      : null;
  }
  return new Promise((resolve) => {
    const el = document.createElement("input");
    el.type = "file";
    el.onchange = () => resolve(el.files?.[0] || null);
    el.oncancel = () => resolve(null);
    el.click();
  });
}
export const prohibited = (m: Material) =>
  /pvc|vinyl|polyvinyl|chlorinat|ptfe|teflon|fibreglass|fiberglass|polycarbonate|\babs\b|unknown|epoxy/i.test(
    m.name + " " + m.finish,
  );
export function validOp(o: Op) {
  return (
    [o.speed, o.power, o.min, o.passes, o.kerf, o.interval, o.angle].every(
      Number.isFinite,
    ) &&
    o.speed > 0 &&
    o.speed <= 1250 &&
    o.min >= 0 &&
    o.power > 0 &&
    o.power >= o.min &&
    o.power <= 100 &&
    Number.isInteger(o.passes) &&
    o.passes > 0 &&
    o.passes <= 100 &&
    o.interval >= 0.025 &&
    o.interval <= 10
  );
}
export const machineKey = (m: Machine) =>
  [m.name, m.w + "×" + m.h, m.watts + "W", m.origin].join(" · ");

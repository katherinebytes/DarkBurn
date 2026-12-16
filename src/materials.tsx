import React, { useState } from "react";
import paper from "paper";
import {
  Plus,
  Star,
  Copy,
  FileOutput,
  Heart,
  ChevronRight,
  Save,
} from "lucide-react";
import { e, studio as s, run } from "./state";
import {
  mats,
  Material,
  Op,
  id,
  operation,
  machineKey,
  put,
  output,
  prohibited,
  validOp,
} from "./model";
import {
  Btn,
  Warn,
  Modal,
  Text,
  Num,
  Select,
  Params,
  Swatch,
  CheckBox,
} from "./ui";
export function Operation() {
  const [o, set] = useState<Op>({ ...s.arg }),
    index = e.ops.findIndex((i) => i.id === o.id);
  const remove = () => {
    if (e.items.some((i) => i.data.op === o.id))
      throw Error("Reassign these objects first");
    e.ops.splice(index, 1);
    e.active = e.ops[0].id;
    e.commit();
    s.close();
  };
  return (
    <Modal
      title={index < 0 ? "Add operation" : "Edit operation"}
      actions={
        <>
          {index >= 0 && e.ops.length > 1 && <Btn onClick={remove}>Remove</Btn>}
          <div className="spacer" />
          <Btn onClick={() => s.close()}>Cancel</Btn>
          <Btn
            cls="primary"
            onClick={() => {
              if (
                !o.name.trim() ||
                !Number.isInteger(o.passes) ||
                o.min > o.power
              )
                throw Error("Check name, passes and power range");
              if (index < 0) e.ops.push(o);
              else e.ops[index] = o;
              e.active = o.id;
              e.mat = { ...e.mat, approved: false };
              e.commit();
              s.close();
            }}
          >
            Apply
          </Btn>
        </>
      }
    >
      <Params op={o} change={set} />
      <p>
        A zero speed or maximum power leaves this operation unconfigured. It can
        still be previewed.
      </p>
    </Modal>
  );
}
export function Materials() {
  const [m, set] = useState<Material>(() => structuredClone(s.arg || e.mat)),
    [q, search] = useState(""),
    [tab, go] = useState("Material"),
    [k, choose] = useState(0);
  const op = m.ops[k],
    fields = ["Material", "Operations", "Stock & notes", "Versions"];
  const change = (patch: Partial<Material>) =>
    set({ ...m, ...patch, approved: false });
  const select = (item: Material) => {
    set(structuredClone(item));
    choose(0);
    go("Material");
  };
  const save = async (apply = false) => {
    if (!m.name.trim() || m.thickness < 0 || m.sw <= 0 || m.sh <= 0)
      throw Error("Check name and sheet size");
    if (prohibited(m) && m.approved)
      throw Error("Material excluded from output");
    const old = s.library.find((x) => x.id === m.id);
    const entry = {
      ...m,
      machine: machineKey(e.machine),
      version: (old?.version || 0) + 1,
    };
    if (old) s.prior = [old, ...s.prior].slice(0, 150);
    s.library = [entry, ...s.library.filter((x) => x.id !== entry.id)];
    await put("prior", s.prior);
    await put("library", s.library);
    set(entry);
    if (apply) {
      e.mat = structuredClone(entry);
      if (entry.ops.length) {
        const used = new Set<string>();
        const mapped = e.ops.map((o) => {
          const match =
            entry.ops.find((v) => v.id === o.id) ||
            entry.ops.find((v) => v.kind === o.kind && !used.has(v.id));
          if (!match) {
            if (e.items.some((i) => i.data.op === o.id)) e.mat.approved = false;
            return o;
          }
          used.add(match.id);
          return { ...match, id: o.id, visible: o.visible, locked: o.locked };
        });
        e.ops = [
          ...mapped,
          ...entry.ops
            .filter((o) => !used.has(o.id))
            .map((o) => ({ ...o, id: id() })),
        ];
      } else e.mat.approved = false;
      e.commit();
      s.close();
    }
    s.log(apply ? "Material applied" : "Preset saved", "INFO", "Materials");
    s.notify(apply ? "Material applied" : "Saved locally");
  };
  const text = (key: keyof Material, label: string) => (
    <Text label={label} value={m[key]} onChange={(v) => change({ [key]: v })} />
  );
  const num = (key: keyof Material, label: string, unit = "mm") => (
    <Num
      label={label}
      value={m[key]}
      min={0}
      unit={unit}
      onChange={(v) => change({ [key]: v })}
    />
  );
  const ops = (o: Op) => {
    const list = m.ops.slice();
    list[k] = o;
    change({ ops: list });
  };
  return (
    <Modal
      wide
      title="Material Studio"
      actions={
        <>
          <Btn
            icon={Copy}
            onClick={() =>
              select({
                ...m,
                name: m.name + " copy",
                approved: false,
                version: 0,
                id: id(),
              })
            }
          >
            Duplicate
          </Btn>
          <Btn
            icon={FileOutput}
            onClick={() => output(m.name + ".dbmat", JSON.stringify(m))}
          >
            Export
          </Btn>
          <div className="spacer" />
          <Btn cls="outline" onClick={() => save()}>
            Save preset
          </Btn>
          <Btn cls="primary" onClick={() => save(true)}>
            Save & apply
          </Btn>
        </>
      }
    >
      <div className="split">
        <div className="side">
          <input
            placeholder="Search materials"
            value={q}
            onChange={(ev) => search(ev.target.value)}
          />
          <Btn
            icon={Plus}
            onClick={() =>
              select({
                ...mats[0],
                name: "New material",
                id: id(),
                version: 0,
                sw: e.machine.w,
                sh: e.machine.h,
              })
            }
          >
            New material
          </Btn>
          {s.library
            .filter((i) =>
              (i.name + " " + i.brand + " " + i.thickness)
                .toLowerCase()
                .includes(q.toLowerCase()),
            )
            .sort((a, b) => +b.fav - +a.fav)
            .map((i) => (
              <Btn
                cls="material"
                active={m.id === i.id}
                key={i.id}
                onClick={() => select(i)}
              >
                <Swatch mat={i} />
                <div>
                  <strong>{i.name}</strong>
                  <small>
                    {i.thickness} mm · v{i.version}
                  </small>
                </div>
                {i.fav && <Star size={13} />}
              </Btn>
            ))}
        </div>
        <div className="stack">
          <div className="row">
            <Swatch mat={m} />
            <div className="grow">
              <h2>{m.name}</h2>
              <small>{m.machine || "Uncalibrated template"}</small>
            </div>
            <Btn
              icon={Heart}
              active={m.fav}
              onClick={() => set({ ...m, fav: !m.fav })}
            >
              Favourite
            </Btn>
          </div>
          <div className="switch wrap">
            {fields.map((t) => (
              <Btn key={t} active={tab === t} onClick={() => go(t)}>
                {t}
              </Btn>
            ))}
          </div>
          {tab === fields[0] && (
            <>
              <div className="pair">
                {text("name", "Material")}
                {num("thickness", "Thickness")}
                {text("brand", "Supplier")}
                {text("finish", "Grade and finish")}
                {num("sw", "Sheet width")}
                {num("sh", "Sheet height")}
              </div>
              {text("safety", "Safety sheet reference and restrictions")}
              <label className="field">
                Reference photo
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(ev) => {
                    const f = ev.target.files?.[0];
                    if (f) {
                      if (f.size > 2e6)
                        return s.notify("Use an image smaller than 2 MB");
                      const r = new FileReader();
                      r.onload = () => change({ photo: String(r.result) });
                      r.readAsDataURL(f);
                    }
                  }}
                />
              </label>
              {prohibited(m) ? (
                <Warn>
                  Excluded from output. Verify material identity and composition
                  before proceeding.
                </Warn>
              ) : (
                <Warn>
                  Check the supplier safety sheet. Never cut PVC, vinyl, unknown
                  plastics or unverified coatings. Confirm extraction and
                  continuous supervision.
                </Warn>
              )}
            </>
          )}
          {tab === fields[1] && (
            <>
              <div className="row">
                <Btn
                  cls="outline"
                  onClick={() => {
                    change({ ops: structuredClone(e.ops) });
                    choose(0);
                  }}
                >
                  Copy current layers
                </Btn>
                <Btn
                  icon={Plus}
                  onClick={() => {
                    change({ ops: [...m.ops, operation("Cut", m.ops.length)] });
                    choose(m.ops.length);
                  }}
                >
                  Add operation
                </Btn>
                <Btn onClick={() => s.open("Calibration sheet")}>
                  Calibration sheet
                </Btn>
              </div>
              {m.ops.length > 0 ? (
                <>
                  <div className="switch wrap">
                    {m.ops.map((item, j) => (
                      <Btn key={j} active={k === j} onClick={() => choose(j)}>
                        {item.name}
                      </Btn>
                    ))}
                  </div>
                  {op && (
                    <>
                      <Params op={op} change={ops} />
                      <Btn
                        onClick={() => {
                          change({ ops: m.ops.filter((_, i) => i !== k) });
                          choose(0);
                        }}
                      >
                        Remove operation
                      </Btn>
                    </>
                  )}
                </>
              ) : (
                <p>
                  Copy your project layers or create operations to store
                  reusable settings for this material.
                </p>
              )}
            </>
          )}
          {tab === fields[2] && (
            <>
              <div className="pair">
                {num("qty", "Sheets remaining", "")}
                {num("cost", "Cost per sheet", "£")}
              </div>
              {text("offcuts", "Offcuts and usable areas")}
              {text("results", "Calibration results and measured kerf")}
              {text("notes", "Notes and expected finish")}
            </>
          )}
          {tab === fields[3] && (
            <>
              {!s.prior.some((v) => v.id === m.id) && (
                <p>No earlier versions saved.</p>
              )}
              {s.prior
                .filter((v) => v.id === m.id)
                .map((v) => (
                  <div className="card" key={v.version}>
                    <div className="row">
                      <strong>
                        v{v.version} · {v.name} · {v.thickness} mm
                      </strong>
                      <Btn onClick={() => select({ ...v, approved: false })}>
                        Load revision
                      </Btn>
                    </div>
                    <p>
                      {v.ops
                        .map(
                          (o) =>
                            o.name + " " + o.speed + " mm/s " + o.power + "%",
                        )
                        .join(" • ")}
                    </p>
                    <p>{v.notes}</p>
                  </div>
                ))}
            </>
          )}
          {!prohibited(m) && (
            <CheckBox
              label="I verified this material and its settings on this ZING"
              value={m.approved && m.machine === machineKey(e.machine)}
              onChange={(v) => {
                if (
                  v &&
                  (!m.ops.length ||
                    !m.ops.every((o) => o.kind === "Guide" || validOp(o)) ||
                    !e.machine.confirmed)
                )
                  return s.notify(
                    "Confirm the machine and complete the Operations tab first",
                  );
                set({ ...m, approved: v, machine: machineKey(e.machine) });
              }}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
export function Calibration() {
  const [v, set] = useState([0, 0, 0, 0, 3]),
    labels = [
      "Minimum speed",
      "Maximum speed",
      "Minimum power",
      "Maximum power",
      "Steps per axis",
    ];
  return (
    <Modal
      title="Calibration sheet"
      actions={
        <Btn
          cls="primary"
          onClick={async () => {
            const [a, b, c, d, n] = v;
            if (
              !a ||
              a > b ||
              !c ||
              c > d ||
              d > 100 ||
              n < 2 ||
              n > 5 ||
              !Number.isInteger(n)
            )
              throw Error("Enter a verified range and 2–5 steps");
            if (e.items.length) await s.record("Recovery");
            e.reset("Calibration");
            e.ops = [];
            e.mat = { ...e.mat, approved: false };
            for (let y = 0; y < n; y++)
              for (let x = 0; x < n; x++) {
                const speed = +(a + ((b - a) * y) / (n - 1)).toFixed(2),
                  power = +(c + ((d - c) * x) / (n - 1)).toFixed(2),
                  op = {
                    ...operation("Engrave", x + y * n),
                    speed,
                    power,
                    name: speed + " mm/s · " + power + "%",
                  };
                e.ops.push(op);
                e.add(
                  new paper.Path.Rectangle(
                    new paper.Rectangle(10 + x * 14, 10 + y * 14, 10, 10),
                  ),
                  e.ops.length - 1,
                );
              }
            e.active = e.ops[0].id;
            e.commit();
            s.close();
          }}
        >
          Create sheet
        </Btn>
      }
    >
      <p>
        Creates a new project. Speed increases down the rows and maximum power
        increases across the columns. Use only a documented range for the
        machine and stock.
      </p>
      <div className="pair">
        {v.map((n, i) => (
          <Num
            key={i}
            label={labels[i]}
            value={n}
            min={0}
            max={i === 4 ? 5 : i < 2 ? 1250 : 100}
            unit={i === 4 ? "" : i < 2 ? "mm/s" : "%"}
            onChange={(u) => set(v.map((x, j) => (i === j ? u : x)))}
          />
        ))}
      </div>
    </Modal>
  );
}

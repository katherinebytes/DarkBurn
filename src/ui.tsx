import { useState, useLayoutEffect, useRef } from "react";
import { X, TriangleAlert } from "lucide-react";
import { studio as s, run } from "./state";
import { safety } from "./protection";
import { mm, Op, Material } from "./model";
export function Btn({
  icon: Icon,
  title,
  children,
  onClick,
  active,
  cls = "",
  disabled = false,
  ...props
}: any) {
  return (
    <button
      type="button"
      aria-label={title}
      aria-pressed={typeof active === "boolean" ? active : undefined}
      title={title}
      disabled={disabled}
      className={cls + (active ? " active" : "")}
      onClick={(event) => run(() => onClick?.(event))}
      {...props}
    >
      {Icon && <Icon size={17} />}
      {children}
    </button>
  );
}
export function Num({
  label,
  value,
  onChange,
  min = -100000,
  max = 100000,
  step = 0.1,
  unit = "",
  disabled = false,
}: any) {
  const [v, set] = useState(String(mm(value || 0)));
  const dirty = useRef(false);
  useLayoutEffect(() => {
    dirty.current = false;
    set(String(mm(value || 0)));
  }, [value]);
  return (
    <label className="field">
      {label && <span>{label}</span>}
      <div className="num">
        <input
          aria-label={label}
          type="number"
          disabled={disabled}
          value={v}
          min={min}
          max={max}
          step={step}
          onChange={(ev) => {
            dirty.current = true;
            set(ev.target.value);
          }}
          onBlur={() => {
            if (!dirty.current) return;
            dirty.current = false;
            if (!v || !Number.isFinite(+v) || +v < min || +v > max) {
              set(String(mm(value || 0)));
              s.notify("Enter a value between " + min + " and " + max);
              return;
            }
            if (+v !== value) run(() => onChange(+v));
          }}
          onKeyDown={(ev) => {
            if (ev.key === "Escape") {
              ev.stopPropagation();
              dirty.current = false;
              set(String(mm(value || 0)));
              ev.currentTarget.blur();
            }
            if (ev.key === "Enter") ev.currentTarget.blur();
          }}
        />
        {unit && <small>{unit}</small>}
      </div>
    </label>
  );
}
export function Modal({
  title,
  children,
  wide = false,
  cls = "",
  actions,
  close = () => s.close(),
}: any) {
  const modal = useRef<HTMLElement>(null);
  const dismiss = useRef(close);
  dismiss.current = close;
  useLayoutEffect(() => {
    const pane = modal.current!;
    const previous = document.activeElement;
    if (!pane.contains(previous)) pane.focus({ preventScroll: true });
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (!safety.stopped && !safety.busy) dismiss.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(
        pane.querySelectorAll<HTMLElement>(
          "button:enabled, input:enabled, select:enabled, textarea:enabled, summary, [tabindex='0']",
        ),
      ).filter((el) => el.getClientRects().length);
      const stop = document.querySelector<HTMLElement>(".estop");
      if (stop) focusable.push(stop);
      if (!focusable.length) return;
      const current = focusable.indexOf(document.activeElement as HTMLElement);
      const next =
        current < 0
          ? event.shiftKey
            ? focusable.length - 1
            : 0
          : (current + (event.shiftKey ? -1 : 1) + focusable.length) %
            focusable.length;
      event.preventDefault();
      focusable[next].focus();
    }
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      if (
        previous instanceof HTMLElement &&
        previous.isConnected &&
        !pane.contains(previous) &&
        !previous.matches(".estop")
      )
        previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      className="veil"
      onMouseDown={(ev) => {
        if (!safety.busy && !safety.stopped && ev.target === ev.currentTarget)
          close();
      }}
    >
      <section
        role="dialog"
        ref={modal}
        tabIndex={-1}
        aria-modal="true"
        aria-label={title}
        className={"modal " + (wide ? "wide " : "") + cls}
      >
        <header>
          <h2>{title}</h2>
          {!safety.stopped && (
            <Btn
              title="Close"
              disabled={safety.busy || s.updating}
              onClick={close}
              icon={X}
            />
          )}
        </header>
        <div className="scroll">{children}</div>
        {actions && <footer>{actions}</footer>}
      </section>
    </div>
  );
}
export function CheckBox({ label, onChange, value }: any) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={!!value}
        onChange={(ev) => onChange(ev.target.checked)}
      />
      {label}
    </label>
  );
}
export function Select({ label, value, options, onChange }: any) {
  return (
    <label className="field">
      {label && <span>{label}</span>}
      <select
        aria-label={label}
        value={value}
        onChange={(ev) => run(() => onChange(ev.target.value))}
      >
        {options.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
}
export function Text({
  label,
  value,
  onChange,
  placeholder = "",
  type = "text",
  autoFocus = false,
}: any) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        autoFocus={autoFocus}
        value={value}
        type={type}
        placeholder={placeholder}
        onChange={(ev) => onChange(ev.target.value)}
      />
    </label>
  );
}
export function Warn({ children }: any) {
  return (
    <div className="warn">
      <TriangleAlert size={17} />
      <div>{children}</div>
    </div>
  );
}
export function Swatch({ mat }: { mat: Material }) {
  return (
    <div
      className={
        "swatch " +
        (/wood|balsa|MDF/i.test(mat.name)
          ? "wood"
          : /cork/i.test(mat.name)
            ? "cork"
            : /acrylic/i.test(mat.name)
              ? "acrylic"
              : "")
      }
      style={mat.photo ? { backgroundImage: 'url("' + mat.photo + '")' } : {}}
    />
  );
}
export function Params({
  op,
  change,
  full = true,
}: {
  op: Op;
  change: (o: Op) => void;
  full?: boolean;
}) {
  const f = (
    k: keyof Op,
    label: string,
    unit: string,
    min: number,
    max: number,
    step = 0.1,
  ) => (
    <Num
      label={label}
      unit={unit}
      value={op[k]}
      min={min}
      max={max}
      step={step}
      onChange={(v) => change({ ...op, [k]: v })}
    />
  );
  return (
    <>
      {full && (
        <div className="row">
          <Text
            label="Layer name"
            value={op.name}
            onChange={(v) => change({ ...op, name: v })}
          />
          <Select
            label="Operation"
            value={op.kind}
            options={["Cut", "Score", "Engrave", "Guide"]}
            onChange={(v) => change({ ...op, kind: v })}
          />
          <label className="field">
            Colour
            <input
              type="color"
              value={op.color}
              onChange={(ev) => change({ ...op, color: ev.target.value })}
            />
          </label>
        </div>
      )}
      {op.kind !== "Guide" && (
        <>
          <div className="pair">
            {f("speed", "Speed", "mm/s", 0, 1250)}
            {f("power", "Max power", "%", 0, 100)}
            {f("min", "Min power", "%", 0, 100)}
            {f("passes", "Passes", "", 1, 100, 1)}
            {op.kind === "Engrave" ? (
              <>
                {f("interval", "Line interval", "mm", 0.025, 10, 0.025)}
                {f("angle", "Scan angle", "°", -360, 360, 1)}
              </>
            ) : op.kind === "Cut" ? (
              f("kerf", "Kerf adjustment", "mm", -10, 10, 0.01)
            ) : null}
          </div>
          <div className="row">
            <CheckBox
              label="Air assist"
              value={op.air}
              onChange={(v) => change({ ...op, air: v })}
            />
            {op.kind === "Engrave" && (
              <CheckBox
                label="Bidirectional"
                value={op.bidir}
                onChange={(v) => change({ ...op, bidir: v })}
              />
            )}
          </div>
        </>
      )}
    </>
  );
}

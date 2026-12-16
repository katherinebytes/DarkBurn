import { useEffect, useMemo, useState } from "react";
import { Pause, Play, Trash2, Download } from "lucide-react";
import { Btn, Warn } from "./ui";
import { output } from "./model";
import { readLogs, clearLogs } from "./activity";
import {
  type Level,
  type LogPage,
  type LogEntry,
  levels,
  selectLog,
  mergeLog,
  logText,
} from "./eventModel";
import { version } from "../package.json";
import "./logs.css";

function Row({ entry: e }: { entry: LogEntry }) {
  const dt = e.ts ? new Date(e.ts) : null;
  return (
    <details className="log-event" data-severity={e.level}>
      <summary>
        <b>{e.level}</b>
        <time title={dt?.toLocaleString()}>
          {dt
            ? dt.toTimeString().slice(0, 8) +
              "." +
              String(dt.getMilliseconds()).padStart(3, "0")
            : "Earlier"}
        </time>
        <span className="log-source">{e.source}</span>
        <span className="log-message">{e.message}</span>
      </summary>
      <div>
        <small>
          #{e.id} · {dt?.toLocaleString() ?? "Imported history"}
          {e.session
            ? " · Session started " + new Date(e.session).toLocaleString()
            : ""}
        </small>
        <p>{e.message}</p>
        {e.detail && <p>{e.detail}</p>}
      </div>
    </details>
  );
}

export function LogViewer({ compact = false }: { compact?: boolean }) {
  const [page, setPage] = useState<LogPage>(),
    [frozen, freeze] = useState<LogPage>();
  const [level, choose] = useState<Level | undefined>(),
    [text, search] = useState(""),
    [source, pick] = useState(""),
    [current, scope] = useState(false);
  const [failure, fail] = useState(""),
    [confirm, ask] = useState(0),
    [limit, show] = useState(80);
  const [generation, reload] = useState(0);
  useEffect(() => {
    let ended = false,
      timer = 0,
      after = 0;
    async function load() {
      try {
        const result = await readLogs(after);
        if (ended) return;
        const first = after === 0;
        after = result.events[0]?.id ?? Math.max(after, result.cleared);
        setPage((old) =>
          first
            ? result
            : result.events.length ||
                result.cleared !== old?.cleared ||
                result.problem !== old?.problem ||
                result.unsaved !== old?.unsaved
              ? mergeLog(old, result)
              : old,
        );
        fail("");
      } catch (e) {
        if (!ended) fail(String(e));
      }
      if (!ended) timer = window.setTimeout(load, 850);
    }
    void load();
    return () => {
      ended = true;
      clearTimeout(timer);
    };
  }, [generation]);
  useEffect(() => show(80), [level, text, source, current]);
  const view = frozen ?? page;
  const base = useMemo(
    () => (view ? selectLog(view, text, source, current) : []),
    [view, text, source, current],
  );
  const matches = useMemo(
    () => (level ? base.filter((e) => e.level === level) : base),
    [base, level],
  );
  const sources = useMemo(
    () =>
      Array.from(
        new Set([...(view?.events.map((e) => e.source) ?? []), source]),
      )
        .filter(Boolean)
        .sort(),
    [view, source],
  );
  if (!view || !page)
    return <p role="status">{failure || "Reading local logs…"}</p>;
  if (compact)
    return (
      <div className="log-view">
        <div
          className="log-list"
          tabIndex={0}
          aria-label="Recent application events"
        >
          {page.events.slice(0, 20).map((e) => (
            <Row key={e.id} entry={e} />
          ))}
          {!page.events.length && <p>No events recorded.</p>}
        </div>
      </div>
    );
  const pending = frozen
    ? page.events.filter((e) => e.id > (frozen.events[0]?.id ?? frozen.cleared))
        .length
    : 0;
  const save = (json: boolean) =>
    output(
      "DarkBurn-log." + (json ? "json" : "txt"),
      json
        ? JSON.stringify(
            { version, exported: new Date().toISOString(), events: matches },
            null,
            2,
          )
        : logText(matches),
    );
  return (
    <section className="log-view" aria-label="Application logs">
      <div className="row log-levels">
        {([undefined, ...levels] as const).map((l) => (
          <Btn
            key={l ?? "all"}
            data-severity={l}
            active={level === l}
            onClick={() => choose(l)}
          >
            {l ?? "All"}{" "}
            <span>
              {l ? base.filter((e) => e.level === l).length : base.length}
            </span>
          </Btn>
        ))}
        <div className="spacer" />
        <Btn
          icon={frozen ? Play : Pause}
          onClick={() => freeze(frozen ? undefined : page)}
        >
          {frozen
            ? "Resume" + (pending ? " (+" + pending + ")" : "")
            : "Freeze view"}
        </Btn>
      </div>
      <div className="log-filters">
        <input
          type="search"
          aria-label="Search logs"
          value={text}
          onChange={(e) => search(e.target.value)}
          placeholder="Search messages and details"
        />
        <select
          aria-label="Log source"
          value={source}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="">All sources</option>
          {sources.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <select
          aria-label="Log session"
          value={current ? "current" : "all"}
          onChange={(e) => scope(e.target.value === "current")}
        >
          <option value="all">All sessions</option>
          <option value="current">This session</option>
        </select>
      </div>
      {(failure || page.problem || page.unsaved > 0) && (
        <Warn>
          {failure ||
            page.problem ||
            page.unsaved + " entries could not be saved."}{" "}
          The displayed history may be incomplete.
        </Warn>
      )}
      <div className="log-actions row">
        <small>{matches.length} matching · newest first</small>
        <div className="spacer" />
        <Btn
          disabled={!matches.length}
          title="Save matching entries as plain text"
          icon={Download}
          onClick={() => save(false)}
        >
          TXT
        </Btn>
        <Btn
          disabled={!matches.length}
          title="Save matching entries as JSON"
          icon={Download}
          onClick={() => save(true)}
        >
          JSON
        </Btn>
        <Btn
          disabled={!view.events.length || !!confirm}
          title="Clear all application logs"
          icon={Trash2}
          onClick={() => ask(view.events[0].id)}
        >
          Clear
        </Btn>
      </div>
      {!!confirm && (
        <div className="row log-confirm">
          <span>
            Delete all application logs through #{confirm}, including hidden
            rows?
          </span>
          <Btn onClick={() => ask(0)}>Cancel</Btn>
          <Btn
            cls="outline"
            onClick={async () => {
              await clearLogs(confirm);
              ask(0);
              freeze(undefined);
              setPage(undefined);
              reload((x) => x + 1);
            }}
          >
            Delete logs
          </Btn>
        </div>
      )}
      <div className="log-list" tabIndex={0} aria-label="Matching log entries">
        {!matches.length && (
          <p>
            {view.events.length
              ? "No entries match these filters."
              : "No log entries yet."}
          </p>
        )}
        {matches.slice(0, limit).map((e) => (
          <Row key={e.id} entry={e} />
        ))}
        {matches.length > limit && (
          <Btn onClick={() => show((n) => n + 80)}>Show older entries</Btn>
        )}
      </div>
      <small>
        Last {view.limit.toLocaleString()} events on this computer. Logs can
        include file names. Select a row for details.
      </small>
    </section>
  );
}

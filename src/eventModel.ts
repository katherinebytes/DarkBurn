export const levels = ["ERR", "WARN", "INFO"] as const;
export type Level = (typeof levels)[number];
export type LogEntry = {
  id: number;
  ts: number;
  session: number;
  level: Level;
  source: string;
  message: string;
  detail: string;
};
export type LogPage = {
  events: LogEntry[];
  session: number;
  limit: number;
  cleared: number;
  unsaved: number;
  problem?: string;
};
export function mergeLog(
  previous: LogPage | undefined,
  delta: LogPage,
): LogPage {
  if (!previous || previous.session !== delta.session) return delta;
  const below = delta.events.at(-1)?.id ?? Infinity;
  const kept = previous.events.filter(
    (e) => e.id > delta.cleared && e.id < below,
  );
  return { ...delta, events: delta.events.concat(kept).slice(0, delta.limit) };
}
export function selectLog(
  page: LogPage,
  text: string,
  source: string,
  current: boolean,
) {
  const words = text.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return page.events.filter((e) => {
    if (
      (source && e.source !== source) ||
      (current && e.session !== page.session)
    )
      return false;
    if (!words.length) return true;
    const fields = [
      e.level,
      e.source,
      e.message,
      e.detail,
      e.ts ? new Date(e.ts).toISOString() : "",
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => fields.includes(word));
  });
}
export function logText(events: LogEntry[]) {
  return (
    events
      .map((e) =>
        [
          e.ts ? new Date(e.ts).toISOString() : "Legacy",
          e.level,
          "[" + e.source + "]",
          e.message,
          e.detail,
        ]
          .filter(Boolean)
          .join("  "),
      )
      .join("\n") + "\n"
  );
}

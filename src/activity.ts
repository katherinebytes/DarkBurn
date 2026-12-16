import { invoke } from "@tauri-apps/api/core";
import { desktop } from "./model";
import { type LogPage, type Level } from "./eventModel";

// Non-desktop previews have no Rust process. Keep their events in this tab.
const preview: LogPage = {
  session: Date.now(),
  events: [],
  cleared: 0,
  limit: 2000,
  unsaved: 0,
};
let seq = 0;
let fault = "";
export function log(
  message: string,
  level: Level = "INFO",
  source = "App",
  detail = "",
) {
  if (desktop) {
    void invoke("record_log", { level, source, message, detail }).catch((e) => {
      fault = String(e);
    });
    return;
  }
  preview.events = [
    {
      id: ++seq,
      ts: Date.now(),
      session: preview.session,
      level,
      source,
      message: message.slice(0, 768),
      detail: detail.slice(0, 1536),
    },
    ...preview.events,
  ].slice(0, preview.limit);
}
export async function readLogs(after = 0): Promise<LogPage> {
  if (!desktop)
    return { ...preview, events: preview.events.filter((r) => r.id > after) };
  const page = await invoke<LogPage>("read_logs", { after });
  if (fault) page.problem = fault;
  return page;
}
export async function clearLogs(through: number) {
  if (desktop) return invoke<void>("clear_logs", { through });
  preview.events = preview.events.filter((e) => e.id > through);
  preview.cleared = through;
}
export function logFailure(source: string, reason: unknown) {
  const message =
    reason instanceof Error
      ? reason.message
      : typeof reason === "string"
        ? reason
        : "Unexpected application error";
  // Do not serialize arbitrary rejected objects or command parameters.
  const detail =
    reason instanceof Error
      ? reason.stack
          ?.split("\n")
          .filter((line) => !line.includes(reason.message))
          .slice(0, 5)
          .join(" · ")
      : "";
  log(message, "ERR", source, detail);
}
export function watchErrors() {
  const failure = (e: ErrorEvent) =>
    logFailure("Runtime", e.error || e.message);
  const rejection = (e: PromiseRejectionEvent) =>
    logFailure("Runtime", e.reason);
  window.addEventListener("error", failure);
  window.addEventListener("unhandledrejection", rejection);
  return () => {
    window.removeEventListener("error", failure);
    window.removeEventListener("unhandledrejection", rejection);
  };
}

// Store wall-clock times so closing DarkBurn or sleeping through the deadline
// doesn't restart a 24-hour timer.
export const DAY = 24 * 60 * 60 * 1000;
export const UPDATE_DIALOG = "Update available";
export type UpdateHistory = {
  installed: string;
  attempt: number;
  success: number;
  available: string;
  pending: boolean;
};

export function restoreHistory(
  installed: string,
  saved: Partial<UpdateHistory> | null,
  now: number,
): UpdateHistory {
  const empty = {
    installed,
    attempt: 0,
    success: 0,
    available: "",
    pending: false,
  };
  // Only the native updater compares versions. Never reuse an offer for a
  // different installed build or trust a timestamp from a rolled-back clock.
  if (
    !saved ||
    saved.installed !== installed ||
    !Number.isSafeInteger(saved.attempt) ||
    !saved.attempt ||
    saved.attempt < 0 ||
    saved.attempt > now
  )
    return empty;
  const success =
    Number.isSafeInteger(saved.success) &&
    saved.success! > 0 &&
    saved.success! <= saved.attempt
      ? saved.success!
      : 0;
  const available =
    success &&
    typeof saved.available === "string" &&
    saved.available !== installed
      ? saved.available
      : "";
  return {
    installed,
    attempt: saved.attempt,
    success,
    available,
    pending: !!available && saved.pending === true,
  };
}

export function due(history: UpdateHistory, now: number) {
  return (
    !history.attempt || now < history.attempt || now - history.attempt >= DAY
  );
}

export function checked(
  history: UpdateHistory,
  now: number,
  result: string | null | undefined,
  prompt: boolean,
): UpdateHistory {
  // A failed request must not erase a previously verified offer.
  if (result === undefined) return { ...history, attempt: now };
  const available = result && result !== history.installed ? result : "";
  return {
    installed: history.installed,
    attempt: now,
    success: now,
    available,
    pending: !!available && prompt,
  };
}

export function canPrompt(
  dialog: string,
  manual: boolean,
  editing: boolean,
  hidden: boolean,
) {
  if (hidden) return false;
  if (dialog === "Preferences") return manual;
  return !dialog && !editing;
}

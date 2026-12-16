import { useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { Btn, CheckBox } from "./ui";
import { studio as s } from "./state";
import { safety as g } from "./protection";
import { desktop } from "./model";
import { version } from "../package.json";

export function Updates() {
  const [review, setReview] = useState(false);
  const available = s.release;
  const blocked =
    s.mode !== "Offline" || g.busy || g.armed || g.stopped || s.polling;
  return (
    <div className="stack">
      <div className="row">
        <strong>DarkBurn {version}</strong>
        <div className="spacer" />
        <Btn
          cls="outline"
          icon={RefreshCw}
          disabled={blocked || !desktop || s.checking || s.updating}
          onClick={() => {
            setReview(false);
            return s.checkRelease();
          }}
        >
          {s.checking ? "Checking…" : "Check for updates"}
        </Btn>
      </div>
      <CheckBox
        label="Check GitHub for updates on launch"
        value={s.autoCheck}
        onChange={(v: boolean) => {
          s.autoCheck = v;
          s.saveSettings();
        }}
      />
      <p>
        Projects stay on this computer. Checking contacts GitHub for the latest
        release. Installation always asks first.
      </p>
      <div role="status" aria-live="polite">
        {!desktop
          ? "Updates require the desktop app."
          : blocked
            ? "Disconnect the machine or simulator before updating."
            : s.updateStatus}
      </div>
      {available && !blocked && !s.updating && (
        <>
          {review ? (
            <>
              <p>
                DarkBurn will save a local recovery copy, verify version{" "}
                {available} and restart. Mint may ask for the administrator
                password in a system prompt.
              </p>
              <div className="row">
                <Btn cls="primary" onClick={() => s.installRelease(available)}>
                  Install and restart
                </Btn>
                <Btn onClick={() => setReview(false)}>Cancel</Btn>
              </div>
            </>
          ) : (
            <Btn
              icon={Download}
              disabled={s.checking}
              cls="primary"
              onClick={() => setReview(true)}
            >
              Update to {available}…
            </Btn>
          )}
        </>
      )}
    </div>
  );
}

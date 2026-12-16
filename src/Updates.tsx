import {
  ArrowRight,
  CheckCircle2,
  Download,
  LoaderCircle,
  RefreshCw,
  RotateCw,
} from "lucide-react";
import { Btn, CheckBox, Modal } from "./ui";
import { studio as s } from "./state";
import { desktop } from "./model";
import { DAY, due } from "./updatePolicy";
import { version } from "../package.json";
import "./updates.css";

function when(timestamp: number) {
  return new Date(timestamp).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function Updates() {
  const history = s.updates;
  const status =
    s.updateStatus ||
    (history.success < history.attempt
      ? "The last check failed. Recheck when you’re online."
      : history.success && !s.release
        ? "DarkBurn is up to date."
        : "");
  return (
    <section className="stack update-settings" aria-label="Software updates">
      <div className="row">
        <div>
          <strong>DarkBurn {version}</strong>
          <small>
            {history.attempt
              ? "Last check · " + when(history.attempt)
              : "No checks yet"}
          </small>
        </div>
        <div className="spacer" />
        <Btn
          cls="outline"
          icon={RefreshCw}
          disabled={!desktop || s.updateBlocked || s.checking || s.updating}
          onClick={() => s.checkRelease()}
        >
          {s.checking ? "Checking…" : "Recheck now"}
        </Btn>
      </div>
      <CheckBox
        label="Check for updates every 24 hours"
        value={s.autoCheck}
        onChange={(enabled: boolean) => s.setAutoCheck(enabled)}
      />
      <p>
        Checks contact GitHub. Projects and logs stay local. You choose when to
        install.
      </p>
      {desktop && s.autoCheck && (
        <small>
          {due(history, Date.now())
            ? "Next check when DarkBurn is idle and disconnected."
            : "Next check due · " + when(history.attempt + DAY)}
        </small>
      )}
      <div role="status" aria-live="polite">
        {!desktop
          ? "Updates require the desktop app."
          : s.updateBlocked
            ? "Disconnect the machine or simulator before updating."
            : s.checking
              ? "Checking GitHub…"
              : status}
      </div>
      {s.release && (
        <Btn
          cls="primary"
          icon={Download}
          disabled={s.checking || s.updating || s.updateBlocked}
          onClick={() => {
            s.manualOffer = true;
            s.presentUpdate();
          }}
        >
          Review update · {version} → {s.release}
        </Btn>
      )}
    </section>
  );
}

export function UpdatePrompt() {
  const available = s.release;
  const busy = s.updating;
  const failed = s.updateStatus.startsWith("Update stopped.");
  return (
    <Modal
      title="Update available"
      cls="update-modal"
      close={() => s.deferUpdate()}
      actions={
        <>
          <Btn disabled={busy} onClick={() => s.deferUpdate()}>
            Later
          </Btn>
          <Btn
            cls="primary"
            icon={busy ? LoaderCircle : RotateCw}
            disabled={busy || s.checking || s.updateBlocked || !available}
            onClick={() => s.installRelease(available)}
          >
            {busy
              ? "Updating…"
              : failed
                ? "Retry installation"
                : "Install and restart"}
          </Btn>
        </>
      }
    >
      <div className="update-intro">
        <Download size={30} aria-hidden="true" />
        <h2>DarkBurn {available} is available</h2>
      </div>
      <div className="update-versions">
        <div>
          <small>Installed</small>
          <strong>{version}</strong>
        </div>
        <ArrowRight size={26} aria-hidden="true" />
        <div>
          <small>New version</small>
          <strong>{available}</strong>
        </div>
      </div>
      <div className="update-note">
        <CheckCircle2 size={19} aria-hidden="true" />
        <div>
          <p>
            DarkBurn will save a recovery copy of your project, verify the
            signed download and restart.
          </p>
          {navigator.platform.includes("Linux") && (
            <small>Mint may ask for your administrator password.</small>
          )}
        </div>
      </div>
      <div className="update-feedback" role="status" aria-live="polite">
        {busy || failed
          ? s.updateStatus
          : s.updateBlocked
            ? "Disconnect the machine before installing."
            : "Choose Later to keep working. The update stays in Preferences."}
      </div>
    </Modal>
  );
}

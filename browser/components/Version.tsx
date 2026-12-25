import { Dialog } from "@base-ui/react/dialog";
import { Download, Undo2 } from "lucide-react";
import {
  type Progress,
  type UpdateRequest,
  type UpdateStatus,
} from "../../shared/schema/updates.ts";
import { short, type Update } from "../lib/update.ts";
import { Status } from "./ui.tsx";

const steps: Record<Progress["step"], string> = {
  start: "Starting",
  download: "Downloading",
  install: "Installing dependencies",
  check: "Checking and building",
  restart: "Restarting",
  done: "Done",
  failed: "Failed",
};

const day = (date?: string) =>
  date && new Date(date).toLocaleDateString([], { dateStyle: "medium" });

const heldReasons = {
  pending: "Its CI is still running, so Ducky does not offer it yet.",
  failed: "Its CI failed, so Ducky does not offer it.",
  none: "It has no CI result, so Ducky does not offer it.",
};

const gatewayNote =
  "This update changes deploy/gateway. The VPS needs its own release.";

export function Version({
  status,
  restarting,
  ask,
}: {
  status: UpdateStatus;
  restarting: boolean;
  ask: (type: UpdateRequest["type"]) => void;
}) {
  const { live, previous, offer, held, problem, run, sending } = status;
  return (
    <>
      <h2 className="mt-6">
        Version
        <code>{short(live.commit)}</code>
      </h2>
      <div className="panel version">
        <div className="row">
          <span>
            <b>{short(live.commit)} is live</b>
            <small>{day(live.date) ?? "Unknown date"}</small>
          </span>
          {!run?.active && !offer && !held && !problem && (
            <Status tone="passed">Up to date</Status>
          )}
        </div>
        {run?.active && (
          <div className="row" role="status">
            <span>
              <b>Installing {short(run.commit)}</b>
              <small>
                {restarting
                  ? "Ducky is away for a few seconds. Agents keep running."
                  : "You can keep using Ducky."}
              </small>
            </span>
            <Status tone="running">
              {run.step === "restart" && sending > 0
                ? "Waiting for a launch or a message"
                : steps[restarting ? "restart" : run.step]}
            </Status>
          </div>
        )}
        {run && !run.active && run.message && (
          <div
            className="row"
            role={run.step === "failed" ? "alert" : "status"}
          >
            <span>
              <b className={run.step === "failed" ? "failed" : ""}>
                {run.step === "failed"
                  ? `${short(run.commit)} was not installed`
                  : `${short(run.commit)} was installed`}
              </b>
              <small>{run.message}</small>
            </span>
            <code>{day(run.at)}</code>
          </div>
        )}
        {offer && (
          <div className="row">
            <span>
              <b>Update available · {short(offer.commit)}</b>
              <small>{day(offer.date)}</small>
              <Changes offer={offer} />
              {offer.gateway && (
                <small className="waiting">{gatewayNote}</small>
              )}
              {offer.commands && (
                <>
                  <small className="waiting">
                    This update changes the macOS services. Run these commands
                    in the Ducky folder on your Mac, with the address of your
                    server.
                  </small>
                  <pre>{offer.commands.join("\n")}</pre>
                </>
              )}
            </span>
            {!offer.commands && (
              <button className="primary" onClick={() => ask("update")}>
                <Download />
                Update
              </button>
            )}
          </div>
        )}
        {held && (
          <div className="row">
            <span>
              <b>{short(held.commit)} is newer</b>
              <small>{heldReasons[held.ci]}</small>
            </span>
            <Status tone={held.ci}>CI</Status>
          </div>
        )}
        {problem && (
          <div className="row">
            <span>
              <small className="waiting">{problem}</small>
            </span>
          </div>
        )}
        {previous && (
          <div className="row">
            <span>
              <b>Previous version · {short(previous.commit)}</b>
              <small>{day(previous.date) ?? "Unknown date"}</small>
            </span>
            <button className="secondary" onClick={() => ask("rollback")}>
              <Undo2 />
              Return to the previous version
            </button>
          </div>
        )}
      </div>
    </>
  );
}

function Changes({ offer }: { offer: NonNullable<UpdateStatus["offer"]> }) {
  return (
    <ul>
      {offer.changes.map(({ title, url }) => (
        <li key={url ?? title}>
          {url ? (
            <a href={url} target="_blank" rel="noreferrer">
              {title}
            </a>
          ) : (
            title
          )}
        </li>
      ))}
    </ul>
  );
}

export function ConfirmUpdate({
  type,
  update: { status, request },
  close,
}: {
  type: UpdateRequest["type"];
  update: Update;
  close: () => void;
}) {
  const target = type === "update" ? status?.offer : status?.previous;
  if (!target)
    return <Dialog.Title>This version is not offered any more</Dialog.Title>;
  const restores = type === "rollback" && status?.previous?.restores;
  return (
    <>
      <Dialog.Title>
        {type === "update" ? "Update to " : "Return to "}
        {short(target.commit)}?
      </Dialog.Title>
      {type === "update" && status?.offer && (
        <div className="version">
          <Changes offer={status.offer} />
        </div>
      )}
      <p>
        Ducky stays available until it restarts, then is away for a few seconds.
        Running agents are not affected.
      </p>
      {type === "update" && status?.offer?.gateway && (
        <p className="waiting">{gatewayNote}</p>
      )}
      {type === "rollback" &&
        (restores ? (
          <p className="waiting">
            The database changed its format since then. If the previous version
            cannot read it, Ducky uses the copy of{" "}
            {new Date(restores).toLocaleString([], {
              dateStyle: "medium",
              timeStyle: "short",
            })}
            . You would lose what you changed in Ducky after that, such as
            project links and paired devices.
          </p>
        ) : (
          <p>The changes that you made in Ducky since then are kept.</p>
        ))}
      {type === "rollback" && status?.previous?.services && (
        <p className="waiting">
          The previous version was made for another version of the macOS
          services. Ducky keeps the current services. If something does not
          work, update again.
        </p>
      )}
      <button
        className="primary"
        disabled={request.isPending}
        onClick={() =>
          request.mutate({ type, commit: target.commit }, { onSuccess: close })
        }
      >
        {type === "update" ? "Confirm update" : "Confirm return"}
      </button>
      {request.isError && (
        <p className="failed" role="alert">
          {request.error.message}
        </p>
      )}
    </>
  );
}

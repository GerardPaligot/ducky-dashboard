import { settingNames } from "../../shared/setting-names.ts";
import { Download, Undo2 } from "lucide-react";
import {
  gatewayNote,
  type Progress,
  type Step,
  type UpdateStatus,
} from "../../shared/schema/updates.ts";
import { remote } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { short } from "../lib/update.ts";
import { Empty, Status } from "./ui.tsx";

const steps: Record<Progress["step"], string> = {
  start: "Starting",
  download: "Downloading",
  install: "Installing dependencies",
  check: "Building",
  restart: "Restarting",
  done: "Done",
  failed: "Failed",
};

const failedSteps: Record<Step, string> = {
  start: "the start of the update",
  download: "the download",
  install: "the packages",
  check: "the build",
  restart: "the restart",
};

const day = (date?: string) =>
  date && new Date(date).toLocaleDateString([], { dateStyle: "medium" });

const heldReasons = {
  pending: "Its CI is still running, so Ducky does not offer it yet.",
  failed: "Its CI failed, so Ducky does not offer it.",
  none: "It has no CI result, so Ducky does not offer it.",
};

// What the owner should know about the first version from another repository.
const isOlder = ({ live, offer }: UpdateStatus) =>
  !!live.date &&
  !!offer?.date &&
  Date.parse(offer.date) < Date.parse(live.date);

export function Version() {
  const { show, update } = useDucky();
  const { restarting, status, unread } = update;
  if (status === null)
    return (
      <p className="muted">
        This copy of Ducky does not run from a release, so this page cannot
        update it.
      </p>
    );
  if (!status)
    return unread ? (
      <p role="alert" className="failed">
        Cannot read the version of Ducky. This page tries again every minute.
      </p>
    ) : (
      <Empty>Reading the version…</Empty>
    );
  const { live, previous, offer, held, problem, run, sending, preparing } =
    status;
  const { command, other, repository } = status;
  return (
    <>
      <h2>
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
                  ? "Ducky is away for a few seconds, or some minutes on a busy Mac. Agents keep running."
                  : "You can keep using Ducky."}
              </small>
            </span>
            <Status tone="running">
              {run.step === "restart" && sending > 0
                ? "Waiting for a launch or a message"
                : preparing && run.step === "start" && !restarting
                  ? "Finishing the preparation"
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
              {run.during && (
                <small>Failed step: {failedSteps[run.during]}</small>
              )}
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
              {other && (
                <>
                  <small className="waiting">
                    The first version from {repository}
                  </small>
                  {!offer.changes.length && (
                    <small>
                      Ducky cannot list the changes, because the two
                      repositories have no commit in common.
                    </small>
                  )}
                  {isOlder(status) && (
                    <small>It is older than your version.</small>
                  )}
                </>
              )}
              <Changes offer={offer} />
              {offer.gateway && (
                <>
                  <small className="waiting">{gatewayNote}</small>
                  <pre>{offer.gatewayCommands?.join("\n")}</pre>
                </>
              )}
              {offer.commands && (
                <>
                  <small className="waiting">
                    This update changes the macOS services. Run these commands
                    in the Ducky folder on your Mac.
                  </small>
                  <pre>{offer.commands.join("\n")}</pre>
                </>
              )}
            </span>
            {!offer.commands && (
              <>
                {offer.ready ? (
                  <Status tone="passed">Ready to install</Status>
                ) : (
                  preparing && <Status tone="running">Preparing</Status>
                )}
                <button
                  className="primary"
                  onClick={() => show({ kind: "version", type: "update" })}
                >
                  <Download />
                  Update
                </button>
              </>
            )}
          </div>
        )}
        {held && (
          <div className="row">
            <span>
              <b>
                {short(held.commit)} is {other ? "the latest there" : "newer"}
              </b>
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
        {repository && (
          <div className="row">
            <span>
              <b>{settingNames.updates}</b>
              <small>{repository}</small>
            </span>
            {!remote && !run?.active && (
              <button
                className="secondary"
                aria-label="Change where the updates come from"
                onClick={() => show({ kind: "repository" })}
              >
                Change
              </button>
            )}
          </div>
        )}
        {command && (
          <div className="row">
            <span>
              <b>Command ducky</b>
              <small>{command.path}</small>
              {command.problem && (
                <small className="waiting">{command.problem}</small>
              )}
              {command.line && <pre>{command.line}</pre>}
            </span>
          </div>
        )}
        {previous && (
          <div className="row">
            <span>
              <b>Previous version · {short(previous.commit)}</b>
              <small>{day(previous.date) ?? "Unknown date"}</small>
            </span>
            <button
              className="secondary"
              onClick={() => show({ kind: "version", type: "rollback" })}
            >
              <Undo2 />
              Return to the previous version
            </button>
          </div>
        )}
      </div>
    </>
  );
}

export function Changes({
  offer,
}: {
  offer: NonNullable<UpdateStatus["offer"]>;
}) {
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

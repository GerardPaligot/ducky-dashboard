import { FlaskConical } from "lucide-react";
import { useId } from "react";
import { subjectText } from "../../shared/state/own-bots.ts";
import { ago } from "../../shared/state/work.ts";
import { type OwnTrial } from "../../shared/schema/own-bots.ts";
import { type OwnJob } from "../../shared/schema/own-job.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { ActButton } from "./ui.tsx";
import { useTry } from "./useOwnBots.ts";

// Asks what the sentence would have started in the last days. It starts nothing.
export function TryIt({
  job: { on, when, writes },
  name,
  problem,
  project,
}: {
  job: Pick<OwnJob, "on" | "when" | "writes">;
  name: string;
  // Why nobody can answer.
  problem?: string;
  project: DuckyProject;
}) {
  const { ask, failed, note, trial, tried, works } = useTry();
  const noteId = useId();
  const sentence = when?.trim();
  const title = name.trim();
  const off =
    problem ??
    (!sentence
      ? "Write when it starts first."
      : !title
        ? "Enter a name first."
        : works
          ? "The Chief of Staff reads the last 7 days."
          : undefined);
  const isOld =
    !!tried &&
    (tried.when !== sentence || tried.on !== on || tried.writes !== writes);
  return (
    <div className="try-it">
      <ActButton
        type="button"
        className="secondary"
        {...{ off, "aria-describedby": noteId }}
        onClick={() =>
          ask({
            ...{ projectId: project.id, name: title, when: sentence! },
            ...{ on, writes },
          })
        }
      >
        <FlaskConical />
        Try it
      </ActButton>
      <small id={noteId}>
        {off ??
          "Asks the Chief of Staff about the last 7 days. It starts nothing."}
      </small>
      <div aria-live="polite">
        {!works && (
          <>
            {isOld && (note || trial) && (
              <p className="waiting">This answer is about the older text.</p>
            )}
            {note && <p>{note}</p>}
            {trial && <Answer trial={trial} />}
          </>
        )}
      </div>
      {failed && (
        <p role="alert" className="failed">
          {failed}
        </p>
      )}
    </div>
  );
}

function Answer({ trial: { answer, events, state } }: { trial: OwnTrial }) {
  const { shown } = useDucky();
  if (state.kind === "failed")
    return <p className="failed">Nobody answered. {state.reason}</p>;
  if (!answer) return null;
  const { no, starts } = answer;
  if (!starts.length)
    return (
      <p>
        <b>It would not start.</b> {no[0]?.why}
      </p>
    );
  return (
    <>
      <p>
        <b>
          It would start{" "}
          {starts.length === 1 ? "once" : `${starts.length} times`}.
        </b>
      </p>
      <ul className="own-starts">
        {starts.map(({ events: ids, on, why }) => (
          <li key={on}>
            <b>{subjectText(on, shown)}</b>
            <span>{why}</span>
            {events
              .filter((e) => ids.includes(e.id))
              .map((e) => (
                <small key={e.id}>
                  {e.title} · {ago(e.at)}
                </small>
              ))}
          </li>
        ))}
      </ul>
    </>
  );
}

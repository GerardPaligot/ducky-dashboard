import { ArrowDown, ArrowUp, Check, Pencil, Undo2, X } from "lucide-react";
import { compassLabels, targetProblem } from "../../shared/compass.ts";
import {
  compassLimits,
  type CompassFields,
  type CompassKind,
  type CompassLine as Line,
  type CompassRequest,
  type CompassView,
} from "../../shared/schema/compass.ts";
import { fieldsToSend } from "../../shared/state/compass.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { Discuss } from "./Discuss.tsx";
import { PullLink } from "./Results.tsx";
import { Status } from "./ui.tsx";
import { type CompassChange } from "./useCompass.ts";

export const CompassFailed = ({
  failed,
  of,
}: {
  failed: CompassChange["failed"];
  // Whether it belongs here.
  of: (request: CompassRequest) => boolean;
}) =>
  failed &&
  of(failed.request) && (
    <p role="alert" className="failed">
      {failed.reason}
    </p>
  );

// What the file says about one principle or goal.
export const Fields = ({
  fields,
  kind,
}: {
  fields: CompassFields;
  kind: CompassKind;
}) => (
  <dl className="compass-text">
    {Object.entries(compassLabels[kind]).flatMap(([key, label]) =>
      fields[key] ? (
        <div key={key}>
          <dt>{label}</dt>
          <dd>
            {key === "command" ? <code>{fields[key]}</code> : fields[key]}
          </dd>
        </div>
      ) : (
        []
      ),
    )}
  </dl>
);

const says = {
  kept: { tone: "idle", label: "Stays as it is" },
  new: { tone: "waiting", label: "New" },
  changed: { tone: "waiting", label: "Changed" },
  removed: { tone: "waiting", label: "To remove" },
};

const answers = {
  accepted: { tone: "passed", label: "Accepted" },
  refused: { tone: "idle", label: "Refused" },
};

// The ones that the owner can change. The number of today is what the command printed.
const editable = (kind: CompassKind) =>
  Object.entries(compassLabels[kind]).filter(
    ([key]) => key !== "today" && key !== "next",
  );

const optional = ["command", "target"];

// One proposed principle or goal, or one of the file that can move.
export function CompassLine({
  decide,
  decisions,
  drop,
  failed,
  isFirst,
  isLast,
  kind,
  line,
  move,
  own,
  write,
}: {
  decide: (answer: Line["answer"], fields?: CompassFields) => void;
  decisions: CompassView["decisions"];
  // Forgets the words of the owner that are not saved.
  drop: () => void;
  failed: CompassChange["failed"];
  isFirst: boolean;
  isLast: boolean;
  kind: CompassKind;
  line: Line;
  move: (by: -1 | 1) => void;
  // Absent while the owner changes nothing.
  own?: CompassFields;
  write: (field: string, text: string) => void;
}) {
  const { answer, before, change, id, name, printed, single, sources } = line;
  const { label, tone } = answer ? answers[answer] : says[change];
  // `whole` is there once the owner asked to change every field.
  const { whole, ...texts } = own ?? {};
  const fields = fieldsToSend(line, texts);
  const needsTarget = !!targetProblem({ change, fields: line.fields }, kind);
  const editing =
    change === "kept" || change === "removed"
      ? []
      : editable(kind).filter(
          ([key]) => whole || (key === "target" && needsTarget),
        );
  const isChanged = Object.keys(texts).length > 0;
  const blank = editing.find(
    ([key]) => !optional.includes(key) && !fields[key],
  );
  const noTarget = targetProblem({ change, fields }, kind);
  const reason = blank ? `Write “${blank[1]}” first.` : noTarget;
  const headId = "compass-" + id;
  return (
    <li className="lesson-part" aria-labelledby={headId}>
      <div className="lesson-head">
        <h4 id={headId}>{name}</h4>
        <Status tone={tone}>{label}</Status>
      </div>
      {!whole && <Fields {...{ kind }} fields={line.fields} />}
      {editing.length > 0 && (
        <div className="compass-fields">
          {editing.map(([key, label]) => (
            <label key={key}>
              {label}
              <textarea
                rows={1}
                maxLength={compassLimits.field}
                value={texts[key] ?? line.fields[key] ?? ""}
                // A line of the file has no line break.
                onChange={(e) =>
                  write(key, e.target.value.replace(/[\r\n]+/g, " "))
                }
              />
            </label>
          ))}
        </div>
      )}
      {change === "changed" && before && (
        <details>
          <summary>What the file says now</summary>
          <Fields {...{ kind }} fields={before} />
        </details>
      )}
      {printed && (
        <details>
          <summary>What the command printed</summary>
          <pre>{printed}</pre>
        </details>
      )}
      {sources.length > 0 && (
        <details>
          <summary>
            From {counted(sources.length, "decision")} or comment
            {sources.length > 1 && "s"}
          </summary>
          <ul className="compass-sources">
            {sources.map(({ choice, comment, pull, url }) => {
              const known = choice ? decisions[choice] : undefined;
              return (
                <li key={choice ?? `${pull}:${comment}`}>
                  {known && (
                    <>
                      <span className="muted compass-asked">{known.asked}</span>
                      <span>{known.said}</span>
                    </>
                  )}
                  {comment && <span>A comment</span>}
                  {url &&
                    (pull ? (
                      <PullLink {...{ url }} number={pull} />
                    ) : (
                      <a href={url}>
                        {choice?.startsWith("plan:") ? "Its plan" : "Its task"}
                      </a>
                    ))}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {single && (
        <p className="waiting">Only one decision shows this. Read it well.</p>
      )}
      <div className="lesson-actions">
        {change !== "kept" && (
          <>
            <button
              className="secondary"
              aria-pressed={answer === "accepted"}
              disabled={!!reason}
              aria-label={"Accept " + name}
              // A second click takes the answer back.
              onClick={() =>
                decide(
                  answer === "accepted" && !isChanged ? undefined : "accepted",
                  isChanged ? fields : undefined,
                )
              }
            >
              <Check />
              Accept
            </button>
            <button
              className="secondary"
              aria-pressed={answer === "refused"}
              aria-label={"Refuse " + name}
              onClick={() =>
                decide(answer === "refused" ? undefined : "refused")
              }
            >
              <X />
              Refuse
            </button>
            {change !== "removed" && (
              <button
                className="secondary"
                aria-label={(own ? "Undo the text of " : "Change ") + name}
                onClick={own ? drop : () => write("whole", "yes")}
              >
                {own ? <Undo2 /> : <Pencil />}
                {own ? "Undo" : "Change"}
              </button>
            )}
            <Discuss
              {...{ name }}
              about={{ kind: "line", of: kind, value: line }}
            />
          </>
        )}
        <span className="compass-moves">
          <button
            className="secondary"
            id={`up-${id}`}
            aria-label={`Move ${name} up`}
            // A disabled button would lose the focus.
            aria-disabled={isFirst}
            onClick={() => !isFirst && move(-1)}
          >
            <ArrowUp />
          </button>
          <button
            className="secondary"
            id={`down-${id}`}
            aria-label={`Move ${name} down`}
            aria-disabled={isLast}
            onClick={() => !isLast && move(1)}
          >
            <ArrowDown />
          </button>
        </span>
      </div>
      {reason && change !== "kept" && (
        <small className="muted block">{reason}</small>
      )}
      <CompassFailed
        failed={failed}
        of={(r) => r.type === "decide" && r.line === id}
      />
    </li>
  );
}

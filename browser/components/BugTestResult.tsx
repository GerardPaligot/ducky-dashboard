import { Check, Trash2 } from "lucide-react";
import { pullAt } from "../../shared/links.ts";
import { sameVersion, versionOf } from "../../shared/bug-tests.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import {
  type BugText,
  type ShownBugTest,
  type Version,
} from "../../shared/schema/bug-tests.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { toolName } from "../../shared/tool-names.ts";
import { useBotChange } from "../lib/bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { amountText } from "../lib/results.ts";
import { timeText } from "../../shared/state/times.ts";
import { ago } from "../../shared/state/work.ts";
import { followedBy } from "./BotForm.tsx";
import { PullLink } from "./Results.tsx";
import { Reason, Status } from "./ui.tsx";
import { type BugTestChange } from "./useBugTests.ts";

type Props = {
  project: DuckyProject;
  bot: Bot;
  test: ShownBugTest;
  change: BugTestChange;
};

const namesOf = (versions: Version[]) =>
  versions.length > 1 ? ["Before", "With the change"] : ["This bot"];

const setupOf = ({
  settings: { orchestrator, provider, model, reasoning },
}: Version) =>
  [
    orchestratorNames[orchestrator],
    toolName({ orchestrator, provider }),
    model ?? "Default model",
    reasoning ?? "Default reasoning",
  ].join(" · ");

// What two versions of a bot found, and what the owner decides about the change.
export function BugTestResult({ project, bot, test, change }: Props) {
  const { createdAt, id, result, state, versions, working } = test;
  const { bugs, clear, leftOut, old, others, unread } = result;
  const names = namesOf(versions);
  const [before, after] = versions;
  const rows: [string, (string | number)[]][] = [
    [
      "Known bugs found",
      result.versions.map(({ found }) => `${found} of ${bugs}`),
    ],
    ["Other findings", result.versions.map((v) => v.others)],
    [
      "Cost of the reviews",
      result.versions.map((v) => (v.cost ? amountText(v.cost) : "Unknown")),
    ],
    ["Time of the reviews", result.versions.map((v) => timeText(v.time))],
  ];
  const pull = (number: number) => pullAt(project.repository, number);
  return (
    <section className="bug-test" aria-label="Last test">
      <h3>Last test</h3>
      <p>
        <Status tone={state.kind === "done" ? "passed" : "waiting"}>
          {state.kind === "stopped" ? "Stopped" : "Finished"}{" "}
          {ago("at" in state ? state.at : createdAt).replace(
            /^now$/,
            "just now",
          )}
        </Status>
      </p>
      {state.kind === "stopped" && <p className="waiting">{state.reason}</p>}
      {state.kind === "stopped" && working > 0 && (
        <p>
          {working === 1
            ? "One of its agents goes on until it ends. Ducky ignores its answer."
            : `${working} of its agents go on until they end. Ducky ignores their answers.`}
        </p>
      )}
      {old && (
        <p className="waiting">The bot changed since, so this result is old.</p>
      )}
      {test.compared > leftOut.length ? (
        <>
          <div
            className="reviewers"
            role="region"
            aria-label="What each version found"
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  <td />
                  {names.map((name, i) => (
                    <th key={name} scope="col">
                      {name}
                      <small>{setupOf(versions[i])}</small>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(([name, values]) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    {values.map((value, i) => (
                      <td key={names[i]}>{value}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {clear === false && (
            <p>
              <b>No clear difference</b>
            </p>
          )}
          {unread > 0 && (
            <p className="muted">
              {unread === 1
                ? "One known bug does not count, because nobody can read its comment any more."
                : `${unread} known bugs do not count, because nobody can read their comments any more.`}
            </p>
          )}
          <p className="muted">
            These bugs come from all the bots of the project. Compare the
            versions, not this bot with another one.
          </p>
        </>
      ) : (
        <p className="empty">No pull request was compared.</p>
      )}
      {after && before.instructions.trim() !== after.instructions.trim() && (
        <details>
          <summary>Instructions of the change</summary>
          <pre>{after.instructions.trim() || "None."}</pre>
        </details>
      )}
      {after && !test.dropped && (
        <Decide {...{ project, bot, test, change }} next={after} />
      )}
      {test.dropped && <p className="muted">You dropped this change.</p>}
      {leftOut.length > 0 && (
        <>
          <h4>
            Left out <code>{leftOut.length}</code>
          </h4>
          <ul className="finding-list" aria-label="Pull requests left out">
            {leftOut.map(({ pull: number, reason }) => (
              <li key={number}>
                <PullLink url={pull(number)} number={number} />
                <span>{reason}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {after &&
        result.versions.map(
          ({ only }, i) =>
            only.length > 0 && (
              <div key={names[i]}>
                <h4>
                  {i
                    ? "Found only with the change"
                    : "Found only before the change"}{" "}
                  <code>{only.length}</code>
                </h4>
                <ul
                  className="finding-list"
                  aria-label={
                    i
                      ? "Found only with the change"
                      : "Found only before the change"
                  }
                >
                  {only.map(({ findings, pull: number, url, ...bug }) => (
                    <li key={findings.join()}>
                      <PullLink url={url ?? pull(number)} number={number} />
                      <Found
                        {...bug}
                        none={
                          bug.textRemoved
                            ? "Its text was removed."
                            : "Its text is in its comment."
                        }
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ),
        )}
      {others.length > 0 && (
        <>
          <h4>
            Other findings <code>{others.length}</code>
          </h4>
          <p className="muted">Nobody judged these. They can be right.</p>
          <ul className="finding-list others" aria-label="Other findings">
            {others.map(({ label, marked, pull: number, versions, ...one }) => (
              <li key={label}>
                <PullLink url={pull(number)} number={number} />
                <Found
                  {...one}
                  none="Its text was removed."
                  note={
                    after && versions.length === 1
                      ? names[versions[0]]
                      : undefined
                  }
                />
                <button
                  className="secondary"
                  aria-pressed={marked}
                  aria-disabled={change.isPending}
                  onClick={() => {
                    if (!change.isPending)
                      change.mutate({
                        ...{ type: "mark", id, pull: number, label },
                        real: !marked,
                      });
                  }}
                >
                  {marked && <Check />}
                  It is a real bug
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

// An agent wrote it, so it is shown as text only.
const Found = ({
  file,
  line,
  text,
  type,
  none,
  note,
}: Partial<BugText> & { none: string; note?: string }) => (
  <span>
    {text ?? <span className="muted">{none}</span>}
    <small>
      {[type, file && file + (line ? ":" + line : ""), note]
        .filter(Boolean)
        .join(" · ")}
    </small>
  </span>
);

// What only this project adds stays apart from the instructions of its team.
function withoutMore(instructions: string, more: string) {
  const end = "\n\n" + more;
  return !more.trim()
    ? { instructions, more }
    : instructions === more
      ? { instructions: "", more }
      : instructions.endsWith(end)
        ? { instructions: instructions.slice(0, -end.length), more }
        : { instructions, more: "" };
}

function Decide({
  bot,
  test: { id, versions },
  change,
  next,
}: Props & { next: Version }) {
  const { data, report } = useDucky();
  const save = useBotChange(() => report("Bot saved"));
  const followed = followedBy(bot, data);
  const now = versionOf(bot);
  if (sameVersion(now, next))
    return <p className="muted">The bot has this change.</p>;
  const reason = sameVersion(now, versions[0])
    ? undefined
    : "The bot is not the one of this test any more. Test the change again before you save it.";
  const busy = save.isPending || change.isPending;
  return (
    <>
      <div className="flex flex-wrap gap-2 my-4">
        <button
          className="primary"
          disabled={!!reason}
          aria-disabled={busy || !!reason}
          onClick={() => {
            if (busy) return;
            const { instructions, more } = withoutMore(
              next.instructions,
              followed?.more ?? "",
            );
            save.mutate(
              {
                type: "save",
                bots: [{ ...bot, settings: next.settings, instructions }],
              },
              followed ? more : undefined,
            );
          }}
        >
          <Check />
          Save the change
        </button>
        <button
          className="secondary"
          aria-disabled={busy}
          onClick={() => {
            if (!busy) change.mutate({ type: "drop", id });
          }}
        >
          <Trash2 />
          Drop it
        </button>
      </div>
      <Reason>{reason}</Reason>
      {save.error && (
        <p role="alert" className="failed">
          {save.error.message}
        </p>
      )}
    </>
  );
}

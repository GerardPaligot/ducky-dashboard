import { ArrowUpRight, Compass, Plus, Rocket, X } from "lucide-react";
import { useEffect, useRef } from "react";
import {
  asLesson,
  changesFile,
  compassKinds,
  compassProblem,
  toDecide,
} from "../../shared/compass.ts";
import { agentIdOf } from "../../shared/launches.ts";
import { learnerOf } from "../../shared/lessons.ts";
import {
  type Compass as Proposed,
  type CompassKind,
  type CompassView,
} from "../../shared/schema/compass.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { compassEntry, writerOfCompass } from "../../shared/state/compass.ts";
import { useDucky } from "../lib/ducky.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { agentEntry, ago, projectProblem } from "../../shared/state/work.ts";
import { BotTag } from "./BotTag.tsx";
import { CompassFailed, CompassLine, Fields } from "./CompassLine.tsx";
import { CompassQuestions } from "./CompassQuestions.tsx";
import { Explain } from "./Explain.tsx";
import { Applied } from "./Learning.tsx";
import { Reason, Status } from "./ui.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";
import { useOwnWords, type CompassChange } from "./useCompass.ts";

const titles = { principles: "Principles", goals: "Goals" };

type Props = {
  change: CompassChange;
  project: DuckyProject;
  view: CompassView;
};

// The open line of the workflow.
export function CompassEntry({ project }: { project: DuckyProject }) {
  const { data, open } = useDucky();
  const head = data.compass?.find((c) => c.projectId === project.id) ?? {
    ...{ projectId: project.id, waits: 0 },
  };
  return (
    <>
      <p>
        {head.waits
          ? `${head.waits} ${head.waits === 1 ? "proposal or question waits" : "proposals and questions wait"} for you.`
          : "What the bots choose between two good options, and what success is."}
      </p>
      <div className="run-actions">
        <button className="secondary" onClick={() => open(compassEntry(head))}>
          <Compass />
          Open the principles and goals
        </button>
      </div>
    </>
  );
}

const without: Record<
  Exclude<CompassView["files"]["goals"]["state"], "ready">,
  string
> = {
  missing: "There is no file yet, so no bot reads one.",
  long: "The file is too long for a bot, so no bot reads it. Shorten it.",
  unreadable:
    "Ducky cannot read the file, so no bot reads it. Each one needs a line that starts with “## ” and its own name.",
};

// The two files as the default branch has them.
export function CompassFiles({
  project,
  view: { counts, files },
}: Pick<Props, "project" | "view">) {
  return compassKinds.map((kind) => {
    const { lines, path, state, url } = files[kind];
    return (
      <section key={kind} aria-label={`The ${kind} of ${project.name}`}>
        <div className="lesson-state">
          <h3>
            {titles[kind]}
            {kind === "principles" && state === "ready" && (
              <Explain of="compassCounts" />
            )}
          </h3>
          {url ? (
            <a
              className="result-link"
              href={url}
              target="_blank"
              rel="noreferrer"
            >
              <code>{path}</code>
              <ArrowUpRight />
            </a>
          ) : (
            <code>{path}</code>
          )}
        </div>
        <div className="panel">
          {state === "ready" ? (
            <ol>
              {lines.map(({ fields, name }) => {
                const count =
                  kind === "principles" &&
                  counts.principles.find((c) => c.name === name);
                return (
                  <li key={name} className="lesson-part">
                    <h4>{name}</h4>
                    <Fields {...{ fields, kind }} />
                    {count && (
                      <small className="muted block">
                        {count.named
                          ? `Named in ${counted(count.named, "work")}, and you decided otherwise in ${count.otherwise}.`
                          : "No bot named it yet."}
                      </small>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p
              className={
                "lesson-part" + (state === "missing" ? "" : " waiting")
              }
            >
              {without[state]}
            </p>
          )}
        </div>
        {kind === "principles" && counts.none > 0 && (
          <small className="muted block">
            {counted(counts.none, "choice")} of the bots had no principle.
          </small>
        )}
      </section>
    );
  });
}

// What an agent proposes, or how to ask for it.
export function Proposal({ change, project, view }: Props) {
  const { data, open, show } = useDucky();
  const { act, busy, failed, head } = change;
  const focus = useKeptFocus<HTMLDivElement>(".compass-proposal");
  const { projectId, proposal } = view;
  const learner = learnerOf(data.bots, project.sourceId);
  const state = proposal?.state;
  const writer = head && writerOfCompass(head, data);
  const hasAnswer =
    state?.kind === "proposed" &&
    !toDecide(proposal!).length &&
    !compassKinds.some((kind) => changesFile(proposal![kind])) &&
    proposal!.questions.some((q) => q.answer);
  const isBusy =
    state?.kind === "working" || (state?.kind === "proposed" && !hasAnswer);
  const works = writer?.kind === "works";
  const problem = projectProblem(project, data);
  const close = (
    <button
      className="secondary"
      aria-disabled={busy}
      aria-label="Close the proposals"
      onClick={() => act({ type: "close", id: proposal!.id })}
    >
      <X />
      Close
    </button>
  );
  const launch = data.assignments?.find((a) => a.requestId === proposal?.id);
  const agent = launch && data.agents.find((a) => a.id === agentIdOf(launch));
  const unseen = !agent || !!data.errors[agent.orchestrator];
  return (
    <div {...focus}>
      <section
        className="compass-proposal"
        tabIndex={-1}
        aria-label="Proposals"
      >
        {!isBusy && (
          <div className="learning-start">
            <button
              className="primary"
              disabled={!learner || works || !!problem}
              aria-disabled={busy || !learner || works || !!problem}
              onClick={() => act({ type: "propose", projectId })}
            >
              <Compass />
              {hasAnswer ? "Propose again with your answers" : "Propose"}
            </button>
            {learner && <BotTag bot={learner} />}
          </div>
        )}
        {learner && !isBusy && (
          <Reason projectId={projectId}>
            {works ? "An agent still writes the last lines." : problem}
          </Reason>
        )}
        {!learner && (
          <p className="missing-bot">
            This project has no Assistant, which does this work.{" "}
            <button
              className="secondary"
              onClick={() =>
                show({ kind: "editBot", project, kinds: ["assistant"] })
              }
            >
              <Plus />
              Create an Assistant
            </button>
          </p>
        )}
        <CompassFailed
          failed={failed}
          of={({ type }) =>
            ["propose", "close", "reopen", "order"].includes(type)
          }
        />
        {(state?.kind === "waiting" || state?.kind === "working") && (
          <>
            <Status tone="running">
              An agent reads the project and what you decided
            </Status>
            {state.kind === "working" && unseen && (
              <p>
                Ducky does not see this agent now. If you close it, its answer
                changes nothing.
              </p>
            )}
            <div className="run-actions">
              {agent && (
                <button
                  className="secondary"
                  onClick={() => open(agentEntry(agent))}
                >
                  Open its agent
                </button>
              )}
              {state.kind === "working" && unseen && close}
            </div>
          </>
        )}
        {state?.kind === "stopped" && (
          <>
            <Status tone="waiting">
              Stopped {ago(state.at).replace(/^now$/, "just now")}
            </Status>
            <p className="waiting">{state.reason}</p>
            <div className="run-actions">{close}</div>
          </>
        )}
        {state?.kind === "empty" && (
          <Status tone="passed">Nothing was worth a proposal</Status>
        )}
        {state?.kind === "applied" && writer && (
          <Applied
            {...{ busy, close, writer }}
            name="them"
            what="accepted lines"
            again={() => act({ type: "reopen", id: proposal!.id })}
          />
        )}
        {proposal && state?.kind === "proposed" && (
          <Lines
            key={proposal.id}
            {...{ change, close, project, proposal, view }}
          />
        )}
      </section>
    </div>
  );
}

function Lines({
  change: { act, busy, failed },
  close,
  project,
  proposal,
  view,
}: Props & { close: React.ReactNode; proposal: Proposed }) {
  const { data, show } = useDucky();
  const { id } = proposal;
  const words = useOwnWords(id);
  // The button that moved a line keeps the focus at its new place.
  const moved = useRef<string>(undefined);
  useEffect(() => {
    if (!moved.current) return;
    document.getElementById(moved.current)?.focus();
    moved.current = undefined;
  }, [proposal]);
  const unsaved = compassKinds
    .flatMap((kind) => proposal[kind])
    .find((l) => words.of(l.id));
  const left = toDecide(proposal).length;
  const hasLines = compassKinds.some((kind) =>
    proposal[kind].some((l) => l.change !== "kept"),
  );
  const canApply =
    hasLines || compassKinds.some((kind) => changesFile(proposal[kind]));
  const problem =
    compassProblem(proposal) ??
    (unsaved
      ? `Save your text of “${unsaved.name}” with Accept, or undo it.`
      : projectProblem(project, data));
  function move(kind: CompassKind, from: number, by: -1 | 1) {
    const lines = proposal[kind].map((l) => l.id);
    const [line] = lines.splice(from, 1);
    lines.splice(from + by, 0, line);
    act({ type: "order", id, kind, lines }, () => {
      moved.current = `${by < 0 ? "up" : "down"}-${line}`;
    });
  }
  return (
    <>
      <p className="lesson-state">
        Nothing changes in the project before you merge the pull request that
        Apply opens.
        <Status tone={left ? "waiting" : "passed"}>
          {left ? `${left} to decide` : "All decided"}
        </Status>
      </p>
      {compassKinds.map((kind) => {
        const lines = proposal[kind];
        return (
          lines.some((l) => l.change !== "kept") && (
            <div key={kind}>
              <h3>Proposed {kind}</h3>
              <p className="muted">
                {kind === "principles"
                  ? "The higher one wins when two apply."
                  : "The first one is the main goal, and wins over the others."}
              </p>
              <div className="panel">
                <ol>
                  {lines.map((line, i) => (
                    <CompassLine
                      key={line.id}
                      {...{ failed, kind, line }}
                      decisions={view.decisions}
                      isFirst={i === 0}
                      isLast={i === lines.length - 1}
                      own={words.of(line.id)}
                      write={(field, text) => words.write(line.id, field, text)}
                      drop={() => words.drop(line.id)}
                      move={(by) => move(kind, i, by)}
                      decide={(answer, fields) =>
                        act(
                          {
                            ...{ type: "decide", id, line: line.id, answer },
                            // Its schema says which of the two it is.
                            fields: fields as never,
                          },
                          () => words.drop(line.id),
                        )
                      }
                    />
                  ))}
                </ol>
              </div>
            </div>
          )
        );
      })}
      <CompassQuestions {...{ act, busy, failed, proposal, words }} />
      <div className="lesson-actions">
        {canApply && (
          <button
            className="primary"
            disabled={!!problem}
            aria-disabled={busy || !!problem}
            onClick={() =>
              !busy &&
              show({
                kind: "launch",
                compass: true,
                lessons: asLesson(proposal, {
                  principles: view.files.principles.path,
                  goals: view.files.goals.path,
                }),
              })
            }
          >
            <Rocket />
            Apply
          </button>
        )}
        {close}
      </div>
      {canApply && <Reason projectId={project.id}>{problem}</Reason>}
      <small className="muted block">
        <b className="name">Close</b> drops the proposals, and you cannot undo
        it. What you refused stays refused, and your answers stay. The cross
        only closes this panel.
      </small>
    </>
  );
}

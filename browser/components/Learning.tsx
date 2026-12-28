import { ArrowUpRight, GraduationCap, Plus, RotateCcw, X } from "lucide-react";
import { type ReactNode } from "react";
import { agentIdOf } from "../../shared/launches.ts";
import { acceptedIn, learnerOf, noLearner } from "../../shared/lessons.ts";
import {
  cameBack,
  mostPulls,
  weeklyPulls,
  type Lesson,
} from "../../shared/schema/lessons.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { unwritten, writerOf } from "../lib/lessons.ts";
import { counted } from "../lib/results.ts";
import {
  agentEntry,
  ago,
  lessonEntry,
  prEntry,
  projectProblem,
  runEntry,
} from "../lib/work.ts";
import { LimitLink } from "./Limits.tsx";
import { GoesOn } from "./Quotas.tsx";
import { BotTag } from "./BotTag.tsx";
import { Reason, Status } from "./ui.tsx";
import { Failed } from "./Lesson.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";
import { useLessonChange, type LessonChange } from "./useLessons.ts";

const recently = (date: string) => ago(date).replace(/^now$/, "just now");

// How an agent of the project reads the comments of the reviewers and proposes rules.
export function Learning({ project }: { project: DuckyProject }) {
  const { data, show } = useDucky();
  const change = useLessonChange(project.id);
  const { act, busy, failed, lesson, weekly } = change;
  const focus = useKeptFocus<HTMLElement>("h2");
  const learner = learnerOf(data.bots, project.sourceId);
  const problem = projectProblem(project, data);
  const reason = !learner
    ? undefined
    : lesson?.state.kind === "working"
      ? "An agent already reads them."
      : lesson?.state.kind === "proposed"
        ? "Decide about the proposals first, or close them."
        : ((lesson && unwritten(lesson, data)) ?? problem);
  return (
    <section
      className="learning"
      aria-label="Learn from the reviews"
      {...focus}
    >
      <h2 tabIndex={-1}>Learn from the reviews</h2>
      <div className="panel">
        <div className="learning-part">
          <p>
            One agent reads the robot comments of the pull requests that were
            merged since the last time, {mostPulls} at most. It proposes rules
            for the mistakes that came back in {cameBack} of them and were
            fixed. It changes nothing, and you decide about each rule.
          </p>
          <div className="learning-start">
            <button
              className="primary"
              disabled={!learner || !!reason}
              // A disabled button would lose the focus.
              aria-disabled={busy || !learner || !!reason}
              onClick={() => act({ type: "learn", projectId: project.id })}
            >
              <GraduationCap />
              Learn from the reviews
            </button>
            {learner && <BotTag bot={learner} />}
          </div>
          <Reason>{reason}</Reason>
          {!learner && (
            <p className="missing-bot">
              {noLearner}{" "}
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
          {failed?.request.type === "learn" && <Failed {...{ failed }} />}
        </div>
        {lesson && (
          <div
            className="learning-part"
            role="group"
            aria-label="The last time"
          >
            <Last lesson={lesson} change={change} />
            {(failed?.request.type === "close" ||
              failed?.request.type === "reopen") && <Failed {...{ failed }} />}
          </div>
        )}
        <label className="row select-project learning-weekly">
          <input
            type="checkbox"
            role="switch"
            checked={weekly}
            // One that is on can always be turned off.
            disabled={!learner && !weekly}
            onChange={(e) =>
              act({
                ...{ type: "weekly", projectId: project.id },
                on: e.target.checked,
              })
            }
          />
          <span>
            <b>Every week</b>
            <small>
              Ducky starts it by itself, once {weeklyPulls} pull requests were
              merged since the last time. It counts in the limits of agents, and
              waits for a free place and for its account.
            </small>
          </span>
        </label>
        {failed?.request.type === "weekly" && (
          <div className="learning-part">
            <Failed {...{ failed }} />
          </div>
        )}
      </div>
    </section>
  );
}

// How far the last one is.
function Last({ lesson, change }: { lesson: Lesson; change: LessonChange }) {
  const { data, open } = useDucky();
  const { act, busy } = change;
  const { id, projectId, pulls, rules, state } = lesson;
  const launch = data.assignments?.find((a) => a.requestId === id);
  const agent = launch && data.agents.find((a) => a.id === agentIdOf(launch));
  // Its tool does not answer, so nobody can stop it.
  const unseen = !agent || !!data.errors[agent.orchestrator];
  const read = counted(pulls.length, "merged pull request");
  const close = (
    <button
      className="secondary"
      aria-disabled={busy}
      onClick={() => act({ type: "close", id })}
    >
      <X />
      Close
    </button>
  );
  switch (state.kind) {
    case "waiting":
      return (
        <>
          <Status tone="waiting">Waits to start</Status>
          <p>
            {state.note} <GoesOn queue={state.queue} />
            <LimitLink queue={state.queue} projectId={projectId} />
          </p>
        </>
      );
    case "working":
      return (
        <>
          <Status tone="running">An agent reads {read}</Status>
          {unseen && (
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
            {unseen && close}
          </div>
        </>
      );
    case "stopped":
      return (
        <>
          <Status tone="waiting">Stopped {recently(state.at)}</Status>
          <p className="waiting">{state.reason}</p>
          <div className="run-actions">{close}</div>
        </>
      );
    case "empty":
      return (
        <>
          <Status tone="passed">Nothing was worth a rule</Status>
          <p>
            It read {read} {recently(state.at)}.
          </p>
        </>
      );
    case "proposed":
      return (
        <>
          <Status tone="waiting">
            {counted(rules.length, "proposal")} for you
          </Status>
          <p>
            It read {read} {recently(state.at)}.
          </p>
          <div className="run-actions">
            <button
              className="secondary"
              onClick={() => open(lessonEntry(lesson))}
            >
              See the proposals
            </button>
          </div>
        </>
      );
    case "applied":
      return <Applied {...{ lesson, change, close }} />;
  }
}

function Applied({
  lesson,
  change: { act, busy },
  close,
}: {
  lesson: Lesson;
  change: LessonChange;
  close: ReactNode;
}) {
  const { data, open } = useDucky();
  const { kind, launch, pull, run, ...writer } = writerOf(lesson, data)!;
  const agent = launch && data.agents.find((a) => a.id === agentIdOf(launch));
  const rules = counted(acceptedIn(lesson).length, "accepted rule");
  const [tone, title] = {
    written: ["passed", `#${pull?.number} has the ${rules}`],
    works: ["running", `An agent writes the ${rules}`],
    ended: [
      "waiting",
      pull
        ? `#${pull.number} with the ${rules} is not open any more`
        : `The agent that wrote the ${rules} ended`,
    ],
  }[kind];
  return (
    <>
      <Status tone={tone}>{title}</Status>
      {kind === "ended" && (
        <p>
          Ducky sees no open pull request with them. If it was merged, the
          project has the rules. If not, show the proposals again to change or
          apply them, or close them.
        </p>
      )}
      <div className="run-actions">
        {pull &&
          (writer.open ? (
            <button
              className="secondary"
              onClick={() => open(prEntry(writer.open!))}
            >
              Open #{pull.number}
            </button>
          ) : (
            <a
              className="secondary"
              href={pull.url}
              target="_blank"
              rel="noreferrer"
            >
              Open #{pull.number} <ArrowUpRight />
            </a>
          ))}
        {agent && (
          <button className="secondary" onClick={() => open(agentEntry(agent))}>
            Open its agent
          </button>
        )}
        {run && (
          <button className="secondary" onClick={() => open(runEntry(run))}>
            See its workflow
          </button>
        )}
        {kind === "ended" && (
          <button
            className="secondary"
            aria-disabled={busy}
            onClick={() => act({ type: "reopen", id: lesson.id })}
          >
            <RotateCcw />
            Show the proposals again
          </button>
        )}
        {kind === "ended" && close}
      </div>
    </>
  );
}

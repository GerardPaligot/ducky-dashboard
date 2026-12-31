import { ArrowUpRight, GraduationCap, Plus, RotateCcw, X } from "lucide-react";
import { type ReactNode } from "react";
import { agentIdOf } from "../../shared/launches.ts";
import { acceptedIn, learnerOf, noLearner } from "../../shared/lessons.ts";
import { type Lesson } from "../../shared/schema/lessons.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { unwritten, writerOf } from "../../shared/state/lessons.ts";
import { counted } from "../../shared/state/stage-line.ts";
import {
  agentEntry,
  ago,
  prEntry,
  projectProblem,
  runEntry,
} from "../../shared/state/work.ts";
import { lessonEntry } from "../../shared/state/lessonsWork.ts";
import { LimitLink } from "./Limits.tsx";
import { GoesOn } from "./Quotas.tsx";
import { BotTag } from "./BotTag.tsx";
import { Choose } from "./Choose.tsx";
import { Explain } from "./Explain.tsx";
import { LearnedRules } from "./LearnedRules.tsx";
import { OwnCorrections } from "./OwnCorrections.tsx";
import { Reason, Status } from "./ui.tsx";
import { Failed } from "./Lesson.tsx";
import { useLessonChange, type LessonChange } from "./useLessons.ts";

const recently = (date: string) => ago(date).replace(/^now$/, "just now");

// How an agent of the project reads the comments of the reviewers and proposes rules.
export function Learning({ project }: { project: DuckyProject }) {
  const { data, show } = useDucky();
  const change = useLessonChange(project.id);
  const { act, busy, failed, lesson, weekly } = change;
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
    <div className="learning">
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
      {lesson && (
        <div className="learning-last" role="group" aria-label="The last time">
          <Last lesson={lesson} change={change} />
          {(failed?.request.type === "close" ||
            failed?.request.type === "reopen") && <Failed {...{ failed }} />}
        </div>
      )}
      <LearnedRules
        project={project}
        stamp={lesson && lesson.id + lesson.state.kind}
      />
      <Choose
        name="When does it learn?"
        explain={<Explain of="weekly" />}
        options={[
          { value: "ask", name: "When I ask" },
          // One that is on can always be turned off.
          { value: "week", name: "Every week", disabled: !learner && !weekly },
        ]}
        value={weekly ? "week" : "ask"}
        choose={(value) =>
          act({
            ...{ type: "weekly", projectId: project.id },
            on: value === "week",
          })
        }
      />
      {failed?.request.type === "weekly" && <Failed {...{ failed }} />}
      <OwnCorrections
        projectId={project.id}
        stamp={lesson && lesson.id + lesson.state.kind}
      />
    </div>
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
      return (
        <Applied
          {...{ busy, close }}
          name="the rules"
          what={counted(acceptedIn(lesson).length, "accepted rule")}
          writer={writerOf(lesson, data)!}
          again={() => act({ type: "reopen", id })}
        />
      );
  }
}

// How far the pull request with what the owner accepted is.
export function Applied({
  again,
  busy,
  close,
  name,
  one,
  what: rules,
  writer: { kind, launch, pull, run, ...writer },
}: {
  // Shows the proposals once more.
  again: () => void;
  busy: boolean;
  close: ReactNode;
  // Such as "the rules".
  name: string;
  // An agent does one thing, instead of writing several.
  one?: true;
  // Such as "3 accepted rules".
  what: string;
  writer: NonNullable<ReturnType<typeof writerOf>>;
}) {
  const { data, open } = useDucky();
  const agent = launch && data.agents.find((a) => a.id === agentIdOf(launch));
  const [tone, title] = {
    written: ["passed", `#${pull?.number} has the ${rules}`],
    works: ["running", `An agent ${one ? "does" : "writes"} the ${rules}`],
    ended: [
      "waiting",
      pull
        ? `#${pull.number} with the ${rules} is not open any more`
        : `The agent that ${one ? "did" : "wrote"} the ${rules} ended`,
    ],
  }[kind];
  return (
    <>
      <Status tone={tone}>{title}</Status>
      {kind === "ended" && (
        <p>
          Ducky sees no open pull request with {one ? "it" : "them"}. If it was
          merged, the project has {name}. If not,{" "}
          {one
            ? "show it again to change or accept it, or leave it."
            : "show the proposals again to change or apply them, or close them."}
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
          <button className="secondary" aria-disabled={busy} onClick={again}>
            <RotateCcw />
            {one ? "Show it again" : "Show the proposals again"}
          </button>
        )}
        {kind === "ended" && close}
      </div>
    </>
  );
}

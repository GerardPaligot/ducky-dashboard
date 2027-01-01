import { ideaJob } from "../../shared/evaluations.ts";
import { hasList } from "../../shared/tasks.ts";
import { Reason } from "../components/ui.tsx";
import {
  ArrowRight,
  CircleCheck,
  ChevronRight,
  CircleDashed,
  Lightbulb,
  Plus,
} from "lucide-react";
import { useContext } from "react";
import { Events } from "../components/Events.tsx";
import { Refusals } from "../components/Refusals.tsx";
import { PlanCard } from "../components/PlanCard.tsx";
import { Busy, TaskState } from "../components/TaskState.tsx";
import { SuggestionRow } from "../components/UpNext.tsx";
import { useKeptFocus } from "../components/useKeptFocus.ts";
import { useDucky } from "../lib/ducky.ts";
import { isUnsure } from "../../shared/state/needs.ts";
import { freeIn, upNext } from "../../shared/state/next.ts";
import { formProblem } from "../../shared/state/computers.ts";
import { ownBotsOf } from "../../shared/state/own-bots.ts";
import { ago, queue, taskEntry } from "../../shared/state/work.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { Attention } from "./Attention.tsx";

type Props = { project: DuckyProject; data: Snapshot };

const most = 5;

// What needs the owner, then where the plan is, then what can start. Without a task list, it
// has the work that the owner wrote. The events of the scripts and the
// refused commands are only information.
export const ProjectOverview = (props: Props) => (
  <>
    <NeedsYou {...props} />
    <Unread project={props.project} />
    <PlanCard project={props.project} />
    {hasList(props.project) ? (
      <ReadyToStart {...props} />
    ) : (
      <OwnWork {...props} />
    )}
    <Ideas project={props.project} />
    <Events projectId={props.project.id} />
    <Refusals projectId={props.project.id} />
  </>
);

// Its bots with a sentence did not start, because nobody read what happened.
function Unread({ project }: Pick<Props, "project">) {
  const { data } = useDucky();
  const failed = ownBotsOf(data).failed.find((f) => f.projectId === project.id);
  return (
    failed && (
      <p className="waiting">
        The Chief of Staff did not say which bots start ({ago(failed.at)}).{" "}
        {failed.reason}
      </p>
    )
  );
}

// A bot tests if an idea is worth it, before anybody builds it.
function Ideas({ project }: Pick<Props, "project">) {
  const { data, show } = useDucky();
  const problem = formProblem(project, data);
  return (
    <section aria-label="Ideas">
      <h2>
        Ideas
        <button
          className="secondary ml-auto"
          disabled={!!problem}
          onClick={() =>
            show({ kind: "launch", writes: true, profile: ideaJob })
          }
        >
          <Lightbulb />
          Evaluate an idea
        </button>
      </h2>
      <Reason projectId={project.id}>{problem}</Reason>
    </section>
  );
}

function NeedsYou({ project, data }: Props) {
  const { data: overview, open, showTab } = useDucky();
  const focus = useKeptFocus<HTMLElement>("h2");
  const items = queue(data, overview);
  // A source that does not answer can hide something. The panel beside the page says it too.
  const isPartial =
    Object.keys(data.errors).length > 0 || isUnsure(project, overview);
  if (!items.length)
    return (
      <section aria-label="Needs you" {...focus}>
        <h2 className="nothing" tabIndex={-1}>
          {!isPartial && <CircleCheck className="done" />}
          {isPartial
            ? "Nothing needs you in the sources that answer."
            : "Nothing needs you."}
        </h2>
      </section>
    );
  return (
    <section aria-label="Needs you" {...focus}>
      <h2 tabIndex={-1}>
        Needs you
        <code>{items.length}</code>
        <button className="textbtn ml-auto" onClick={() => showTab("board")}>
          Show all <ArrowRight />
        </button>
      </h2>
      <div className="panel">
        <Attention data={data} items={items.slice(0, most)} open={open} />
      </div>
    </section>
  );
}

function ReadyToStart({ project, data }: Props) {
  const { data: overview, showTab } = useDucky();
  const { ready, incomplete } = upNext(data, useContext(Busy));
  const free = freeIn(ready, project.id, overview);
  return (
    <section aria-label="Ready to start">
      <h2>
        Ready to start
        <code>{free.length}</code>
        <button className="textbtn ml-auto" onClick={() => showTab("tasks")}>
          All tasks <ArrowRight />
        </button>
      </h2>
      {(incomplete || !free.length) && (
        <p className="muted">
          {!free.length && "No task is ready to start. "}
          {incomplete &&
            "Ducky could not check everything, so this list may be incomplete."}
        </p>
      )}
      {free.length > 0 && (
        <div className="panel">
          {free.slice(0, most).map((suggestion) => (
            <SuggestionRow key={suggestion.task.id} {...suggestion} />
          ))}
        </div>
      )}
    </section>
  );
}

// The work of a project without a task list. It leaves once it is done.
function OwnWork({ project, data }: Props) {
  const { data: overview, open, show } = useDucky();
  const problem = formProblem(project, overview);
  const work = data.tasks.filter((t) => !t.linkedOnly && !t.completed);
  const focus = useKeptFocus<HTMLElement>("h2");
  return (
    <section aria-label="Work" {...focus}>
      <h2 tabIndex={-1}>
        Work
        <code>{work.length}</code>
        <button
          className="primary ml-auto"
          disabled={!!problem}
          onClick={() => show({ kind: "launch", writes: true })}
        >
          <Plus />
          New work
        </button>
      </h2>
      <Reason projectId={project.id}>{problem}</Reason>
      <p className="muted">
        {work.length
          ? "What you wrote for the agents of this project, until it is done."
          : "This project has no task list. Write what you want, and an agent does it."}
      </p>
      {work.length > 0 && (
        <div className="panel">
          {work.map((task) => (
            <button
              key={task.id}
              className="row task"
              onClick={() => open(taskEntry(task))}
            >
              <CircleDashed />
              <b>
                {task.title}
                <TaskState task={task} data={data} />
              </b>
              <ChevronRight />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

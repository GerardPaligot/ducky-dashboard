import { ArrowRight, CircleCheck } from "lucide-react";
import { useContext } from "react";
import { PlanCard } from "../components/PlanCard.tsx";
import { Busy } from "../components/TaskState.tsx";
import { SuggestionRow } from "../components/UpNext.tsx";
import { useKeptFocus } from "../components/useKeptFocus.ts";
import { useDucky } from "../lib/ducky.ts";
import { isUnsure } from "../lib/needs.ts";
import { upNext } from "../lib/next.ts";
import { roadmapsOf, takenTasks } from "../lib/steps.ts";
import { queue } from "../lib/work.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { Attention } from "./Attention.tsx";

type Props = { project: DuckyProject; data: Snapshot };

const most = 5;

// What needs the owner, then where the plan is, then what can start.
export const ProjectOverview = (props: Props) => (
  <>
    <NeedsYou {...props} />
    <PlanCard project={props.project} />
    <ReadyToStart {...props} />
  </>
);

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
  const taken = takenTasks(roadmapsOf(project.id, overview));
  const { ready, incomplete } = upNext(data, useContext(Busy));
  const free = ready.filter(({ task }) => !taken.has(task.id));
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

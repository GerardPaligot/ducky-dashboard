import { Dialog } from "@base-ui/react/dialog";
import { ArrowUpRight } from "lucide-react";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
} from "react";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { takingSplits } from "../../shared/splits.ts";
import { tasksOf } from "../../services/index.ts";
import { demoMode } from "../lib/connection.ts";
import { useResultChange } from "../lib/completions.ts";
import { useDrafts } from "../lib/drafts.ts";
import { useDucky } from "../lib/ducky.ts";
import { type LineId } from "../lib/navigation.ts";
import { focusIn, placeIn, type Linked } from "../lib/screen.ts";
import { lastSplit } from "../lib/splits.ts";
import { endOf } from "../lib/task-ends.ts";
import { settle } from "../lib/stage-lines.ts";
import { askerOf, askersOf, versionOf } from "../lib/stage-now.ts";
import { type Part, type PartId, type PartState } from "../lib/stage-path.ts";
import { type Subject } from "../lib/stage-subject.ts";
import { stageOf, type Stage } from "../lib/stage.ts";
import { type Entry } from "../lib/work.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { Goal } from "./Goal.tsx";
import { SplitCard, SplitPast } from "./SplitCard.tsx";
import { PartOf } from "./SplitRows.tsx";
import { TaskEndCard } from "./TaskEnd.tsx";
import { TaskCard } from "./TaskCard.tsx";
import { TaskLine } from "./TaskLines.tsx";
import { OutsideLabel } from "./Outside.tsx";
import { OwnCorrections } from "./OwnCorrections.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";

const partNames: Record<PartId, string> = {
  code: "Code",
  pull: "Pull request",
  review: "Review",
  final: "Final check",
  merged: "Merged",
  ended: "Done",
  work: "Work",
  evaluation: "Evaluation",
  completed: "Completed",
};

const stateNames: Record<PartState, string> = {
  done: "done",
  now: "now",
  you: "waits for you",
  later: "later",
};

const Path = ({ path }: { path: Part[] }) => (
  <ol className="task-path" aria-label="Path of the task">
    {path.map(({ id, state }) => (
      <li key={id} className={state}>
        <b>{partNames[id]}</b> <small>{stateNames[state]}</small>
      </li>
    ))}
  </ol>
);

// How much was said in it, because each message can have new words of the owner.
const saidIn = (parts: { events: unknown[] }[]) =>
  parts.reduce((sum, { events }) => sum + events.length, 0);

// The same screen for a task, a workflow and a design, wherever it opens: where the work
// is, what to do now, and one line for each other part.
export function TaskScreen({
  subject: about,
  project,
  source,
  linked,
}: {
  subject: Subject;
  // The project on screen, when it has this work.
  project?: DuckyProject;
  // The panel to return to. A task with an address needs none.
  source?: Entry;
  // The line to go to. Each click has its own one.
  linked?: Linked;
}) {
  const { data: overview, kept } = useDucky();
  const id = about.taskId ?? about.run!.id;
  // Where the owner was before a dialog took the place of this screen.
  const [before] = useState(() =>
    kept.current?.id === id ? kept.current : undefined,
  );
  const [opened, setOpened] = useState(before?.opened ?? []);
  const [read, setRead] = useState(opened);
  const [more, setMore] = useState(!!before?.more);
  const [chosen, choose] = useState(before?.chosen);
  const [order, setOrder] = useState<LineId[]>([]);
  // The line that has the focus.
  const [focused, setFocused] = useState<LineId>();
  // The card as it was when the owner started to write in it.
  const [held, hold] = useState<Stage>();
  const [target, goTo] = useState<Linked>();
  const drafts = useDrafts();
  const on = [
    ...(about.taskId ? ["Task:" + about.taskId] : []),
    ...(about.run ? ["Workflow:" + about.run.id] : []),
  ];
  const cardChange = useWorkflowChange({ on, done: () => hold(undefined) });
  const ending = useResultChange({ on, done: () => hold(undefined) });
  const lineChange = useWorkflowChange({ on });
  const screen = useRef<HTMLDivElement>(null);
  const area = useKeptFocus<HTMLDivElement>(".task-now");

  // Reads all the lists, so a key in the field of the card must not do it again.
  const sent = useMemo(() => stageOf(about, { chosen }), [about, chosen]);
  const unsent =
    drafts.leftGoals(about).length > 0 ||
    askersOf(sent.now, about).some(
      (asked) => drafts.left(asked, held?.now ?? sent.now).length > 0,
    );
  const live = useMemo(
    () => (unsent ? stageOf(about, { chosen, unsent }) : sent),
    [about, chosen, sent, unsent],
  );
  const sending = cardChange.busy || ending.busy;
  const changed = !!held && versionOf(held.now) !== versionOf(live.now);
  const shown = changed ? held : live;
  const asker = askerOf(shown.now, shown.subject);
  // Also a text from before a dialog.
  if (
    !held &&
    !sending &&
    ["run", "design", "result"].includes(live.now.kind) &&
    asker &&
    drafts.isUnsent(asker)
  )
    hold(live);

  const reading = new Set([...opened, ...(focused ? [focused] : [])]);
  const next = settle(
    order,
    live.lines.map((l) => l.id),
    reading,
  );
  if (next.join() !== order.join()) setOrder(next);

  const open = (line: LineId) => {
    if (!opened.includes(line)) setOpened([...opened, line]);
    if (!read.includes(line)) setRead([...read, line]);
  };
  const toggle = (line: LineId) =>
    opened.includes(line)
      ? setOpened(opened.filter((l) => l !== line))
      : open(line);
  const see = (line: LineId) =>
    live.lines.some((l) => l.id === line)
      ? () => {
          open(line);
          goTo({ line });
        }
      : undefined;
  // Each link counts once, so that the return from a dialog does not move the owner.
  const [followed, follow] = useState(before?.linked);
  if (linked?.line && linked !== followed) {
    follow(linked);
    see(linked.line)?.();
  }

  useLayoutEffect(() => {
    const line =
      target?.line &&
      screen.current?.querySelector<HTMLElement>(
        `[data-line=${target.line}] > summary`,
      );
    if (!line) return;
    line.scrollIntoView({ block: "start" });
    line.focus({ preventScroll: true });
  }, [target]);
  // Before the dialog looks for its first focus.
  useLayoutEffect(() => {
    if (before?.place && !target) focusIn(screen.current!, before.place);
  }, []);
  useLayoutEffect(() => {
    kept.current = {
      ...{ id, opened, more, chosen, linked: followed },
      place: kept.current?.id === id ? kept.current.place : undefined,
    };
  });

  const runs = (live.subject.overview.workflows?.runs ?? []).filter((r) =>
    about.taskId ? r.taskId === about.taskId : r.id === about.run?.id,
  );
  const { completion, design, earlier } = live.subject;
  const results = [completion ?? [], earlier].flat();
  // A design has its launch before its workflow, and a task without a pull request can have
  // no workflow.
  const works = [
    ...new Set(
      [
        ...[...runs, ...results].map((x) => x.id),
        design?.builder.requestId ?? [],
      ].flat(),
    ),
  ];
  const last = lastSplit(about.taskId, overview);
  // It says what to do about the task until all its sub tasks are over.
  const split = last && takingSplits([last])[0];
  const end = endOf(about.taskId, overview);
  const parts = { project, source, drafts };
  const isField = ({ target }: FocusEvent) =>
    target instanceof HTMLTextAreaElement;
  return (
    <div
      className="task-screen"
      ref={screen}
      // After the line and the card, because a render between them would give the focus
      // back to the one that it leaves.
      onFocus={({ target }) => {
        const place = placeIn(target);
        if (kept.current) kept.current.place = place;
        setFocused(place.line);
      }}
      onBlur={({ currentTarget, relatedTarget }) => {
        if (!currentTarget.contains(relatedTarget)) setFocused(undefined);
      }}
    >
      {about.taskId && <PartOf taskId={about.taskId} />}
      {live.path && !split && <Path path={live.path} />}
      <div
        ref={area.ref}
        onFocus={(e) => {
          area.onFocus();
          if (isField(e) && !held && !sending) hold(live);
        }}
        onBlur={(e) => {
          area.onBlur(e);
          if (isField(e) && !changed && !(asker && drafts.isUnsent(asker)))
            hold(undefined);
        }}
      >
        {end && <TaskEndCard end={end} />}
        {split ? (
          <SplitCard split={split} source={source} />
        ) : (
          <TaskCard
            {...parts}
            stage={shown}
            subject={shown.subject}
            others={changed ? [] : live.others}
            choose={(id) => {
              hold(undefined);
              choose(id);
            }}
            change={cardChange}
            ending={ending}
            written={asker ? drafts.of(asker) : []}
            write={(text, part) => asker && drafts.write(asker, text, part)}
            see={see}
            more={more}
            setMore={setMore}
            changed={changed}
            showNew={() => {
              hold(undefined);
              choose(undefined);
            }}
          />
        )}
        {last && !split && <SplitPast split={last} source={source} />}
      </div>
      {live.subject.goal && (
        <Goal
          key={live.subject.goal.id}
          goal={live.subject.goal}
          drafts={drafts}
        />
      )}
      <div className="task-lines">
        {next.map((id) => (
          <TaskLine
            key={id}
            {...parts}
            id={id}
            line={live.lines.find((l) => l.id === id)}
            stage={shown}
            subject={live.subject}
            change={lineChange}
            see={see}
            open={opened.includes(id)}
            read={read.includes(id)}
            toggle={() => toggle(id)}
          />
        ))}
      </div>
      {project && works.length > 0 && (
        <OwnCorrections
          projectId={project.id}
          works={works}
          stamp={[
            ...runs.map(({ blocks = [], checks = [] }) =>
              saidIn([...blocks, ...checks]),
            ),
            saidIn(results),
            design?.builder.requestId,
            design?.state.kind,
          ].join()}
        />
      )}
    </div>
  );
}

// What stands above the screen of a task.
export function TaskHead({ label, task }: { label: string; task: Task }) {
  return (
    <>
      <p className="label">{label}</p>
      <Dialog.Title>{task.title}</Dialog.Title>
      <div className="task-facts">
        <span>
          {task.completed ? "Completed" : "Open"}
          {task.due && " · Due " + task.due}
          {task.author && " · "}
          <OutsideLabel task={task} />
        </span>
        {!demoMode && /^https?:\/\//.test(task.url) && (
          <a href={task.url} target="_blank" rel="noreferrer">
            Open {tasksOf(task.id).name} <ArrowUpRight />
          </a>
        )}
      </div>
      {(task.assignee || !!task.labels?.length) && (
        <p className="task-tags">
          {[task.assignee, task.labels?.join(", ")].filter(Boolean).join(" · ")}
        </p>
      )}
    </>
  );
}

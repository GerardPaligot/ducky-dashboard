import { ReadTimes } from "../components/ReadTimes.tsx";
import { ChevronRight, GitBranch } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CleanupBar } from "../components/CleanupBar.tsx";
import { Empty } from "../components/ui.tsx";
import { focusAfter, WorktreeRow } from "../components/WorktreeRow.tsx";
import { Refused } from "../lib/connection.ts";
import { clicks } from "../lib/clicking.ts";
import { useDucky } from "../lib/ducky.ts";
import { dropForm, FormContext, useKept } from "../lib/forms.ts";
import { worktreeHash } from "../lib/navigation.ts";
import { type View } from "../lib/view.ts";
import {
  removalForm,
  sizeText,
  useSizes,
  useWorktreeList,
  type Checked,
  type Result,
} from "../lib/worktrees.ts";
import {
  belongs,
  canSelect,
  readyWorktrees,
  sectionOf,
  sections,
  type SectionName,
} from "../../shared/state/worktrees.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import {
  type Worktree,
  type WorktreeList,
  type WorktreePlace,
} from "../../shared/schema/worktrees.ts";
import { taskName } from "../../shared/tasks.ts";

function Worktrees() {
  const { data, filter, worktreePlace: place } = useDucky();
  const check = useWorktreeList(data.projects, true);
  return (
    <>
      <ReadTimes times={check.times ?? []} />
      <WorktreeBoard
        key={worktreeHash(place)}
        check={check}
        matches={filter.matches}
        {...place}
      />
    </>
  );
}

// The other projects whose pages show the same worktrees.
function useSharing(project?: LinkedProject, worktrees: Worktree[] = []) {
  const { projects = [], sources = [] } = useDucky().data;
  if (!project) return [];
  const shared = new Set(worktrees.flatMap((w) => w.sourceIds));
  return [
    ...projects.filter((p) => p.id !== project.id && shared.has(p.sourceId)),
    // Those without tasks have no page, but their worktrees are here too.
    ...sources.filter(
      (s) => shared.has(s.id) && !projects.some((p) => p.sourceId === s.id),
    ),
  ].map((p) => p.name);
}

// Why nothing can be removed here while a removal runs in another place, or where its
// result is.
function useElsewhere(place: WorktreePlace) {
  const { data, worktrees } = useDucky();
  const { from, removing } = worktrees;
  if (!from || worktrees.at(place).results.length) return {};
  const { projectId, taskId, pull } = from;
  const isHere = projectId === place.projectId;
  const project = data.projects?.find((p) => p.id === projectId);
  const list =
    isHere && (taskId || pull)
      ? `the list of a ${taskId ? "task" : "pull request"}`
      : undefined;
  const name =
    list ??
    (projectId ? (project?.name ?? "another project") : "the page Worktrees");
  if (removing)
    return {
      busy: `Ducky is still removing worktrees from ${name}. Wait until it is done.`,
    };
  return {
    result: {
      name: name + (project && !list ? ", in its tab Code" : ""),
      hash: projectId && !project ? undefined : worktreeHash(from),
      isHere,
    },
  };
}

interface Selection {
  // In the section where the owner selected them.
  picked: { id: string; title: string; section: SectionName }[];
  // The titles of the ones that left with a new check.
  left: string[];
}

const pick = (list: Worktree[]) =>
  list.map((w) => ({ id: w.id, title: w.title, section: sectionOf(w) }));

// It starts empty, or with the ready ones of a task or a pull request. A row with a result is
// not selected again. It ends with the page, or once Ducky took it.
function useSelection(
  list: WorktreeList | undefined,
  results: Result[],
  place: WorktreePlace,
) {
  const began = useRef(false);
  const [selection, setSelection] = useKept<Selection | undefined>(
    "selection",
    began.current ? { picked: [], left: [] } : undefined,
  );
  if (selection) began.current = true;
  if (list && !selection) {
    const ready =
      place.taskId || place.pull
        ? readyWorktrees(list, place).filter(
            (w) => !results.some((r) => r.worktree.id === w.id),
          )
        : [];
    setSelection({ picked: pick(ready), left: [] });
  }
  const { picked, left } = selection ?? { picked: [], left: [] };
  const stays = ({ id, section }: Selection["picked"][number]) =>
    list?.worktrees.some(
      (w) => w.id === id && canSelect(w) && sectionOf(w) === section,
    );
  // It has to be selected again if it becomes ready later.
  if (list && !picked.every(stays))
    setSelection({
      picked: picked.filter(stays),
      left: [
        ...left,
        ...picked.filter((p) => !stays(p)).map(({ title }) => title),
      ],
    });
  return {
    selected:
      list?.worktrees.filter((w) => picked.some(({ id }) => id === w.id)) ?? [],
    left,
    select: (worktrees: Worktree[], on: boolean) =>
      setSelection({
        picked: [
          ...picked.filter(({ id }) => !worktrees.some((w) => w.id === id)),
          ...(on ? pick(worktrees) : []),
        ],
        left: [],
      }),
  };
}

type BoardProps = {
  check: Checked;
  matches: (text: string) => boolean;
  project?: LinkedProject;
  taskId?: string;
  pull?: string;
};

// The worktrees of one project, one task or one pull request, or all of them.
export function WorktreeBoard(props: BoardProps) {
  const { project, taskId, pull } = props;
  const form = removalForm({ projectId: project?.id, taskId, pull });
  return (
    <FormContext value={form}>
      <Board key={form} form={form} {...props} />
    </FormContext>
  );
}

function Board({
  check,
  form,
  matches,
  project,
  taskId,
  pull,
}: BoardProps & { form: string }) {
  // Only a removal that did not start brings its selection back.
  useState(() => {
    if (!clicks.list().some((c) => c.form === form)) dropForm(form);
  });
  const { data, go, report, showTab, worktrees } = useDucky();
  const { data: list, error } = check;
  // After a merge, the owner sees why the others stay.
  const [open, setOpen] = useState({ ready: true, look: !!pull, use: !!pull });
  const place: WorktreePlace = { projectId: project?.id, taskId, pull };
  const { order, results, running, dismiss, forget } = worktrees.at(place);
  // The others are gone, so they have no row.
  const pending = results.filter((r) => r.state !== "removed");
  const { selected, left, select } = useSelection(list, pending, place);
  const {
    data: measured,
    isPending,
    isPlaceholderData,
  } = useSizes(
    open.look ||
      open.use ||
      selected.some((w) => ["recent", "reading"].includes(w.group)),
    !!list,
  );
  // The placeholder is an answer without the ones that are not safe.
  const measuring = isPending || isPlaceholderData || measured?.measuring;
  const { busy, result: elsewhere } = useElsewhere(place);
  const sharing = useSharing(project, list?.worktrees);
  const locked = !data.sources || worktrees.removing;

  const all = list?.worktrees.filter((w) => belongs(w, place)) ?? [];
  // A row with a result stays where it was, whatever a new check says.
  const rest = all.filter((w) => !pending.some((r) => r.worktree.id === w.id));
  const rows = [...pending.map((r) => r.worktree), ...rest];
  if (pending.length) {
    const rank = (w: Worktree) =>
      order.includes(w.id) ? order.indexOf(w.id) : order.length;
    rows.sort((a, b) => rank(a) - rank(b));
  }
  const visible = (w: Worktree) =>
    matches(
      [
        w.title,
        w.branch,
        // It would match every row of the project.
        !project && w.project,
        w.id,
        sections[sectionOf(w)],
        w.pr && `#${w.pr.number} ${w.pr.title}`,
        ...w.agents.map((a) => a.title),
      ]
        .filter(Boolean)
        .join(" "),
    );
  const sizeOf = (w: Worktree) => {
    if (w.group === "missing") return;
    const size = measured?.sizes[w.id];
    if (typeof size === "number") return sizeText(size);
    return size === undefined && measuring ? "Measuring…" : "Size unknown";
  };
  // Where every one is gone, the line has nothing more to say once the owner leaves.
  const leave = useRef<() => void>(undefined);
  useEffect(() => {
    leave.current = results.length && !pending.length ? forget : undefined;
  });
  useEffect(() => () => leave.current?.(), []);
  // Once every row that leaves is gone, and only if the list is still on screen.
  const moveFocus = useRef<ReturnType<typeof focusAfter>>(undefined);
  useLayoutEffect(() => {
    moveFocus.current?.({ preventScroll: true });
    moveFocus.current = undefined;
  });
  async function keep(w: Worktree, kept: boolean, row: Element | null) {
    if (kept) select([w], false);
    if (!(await worktrees.keep(w, kept))) return;
    // Unless the owner went on to something else.
    const { activeElement: focused, body } = document;
    if (row && (focused === body || row.contains(focused))) focusAfter(row)();
    report(
      `${kept ? "Kept" : "Not kept any more"}. Find it under ${sections[sectionOf({ ...w, kept })]}.`,
    );
  }

  const rowOf = (w: Worktree) => {
    const section = sectionOf(w);
    const result = pending.find((r) => r.worktree.id === w.id);
    const disabled = locked || worktrees.saving.includes(w.id);
    return (
      <WorktreeRow
        key={w.id}
        worktree={w}
        showProject={!project}
        size={sizeOf(w)}
        onLeave={(row) => (moveFocus.current = focusAfter(row))}
        result={result}
        pick={
          !result &&
          canSelect(w) && (
            <input
              type="checkbox"
              id={w.id}
              checked={selected.includes(w)}
              disabled={disabled}
              onChange={(e) => select([w], e.target.checked)}
            />
          )
        }
        action={
          (w.kept || section === "ready") && (
            <button
              className="secondary"
              aria-label={(w.kept ? "Stop keeping · " : "Keep · ") + w.title}
              disabled={disabled}
              onClick={(e) =>
                keep(w, !w.kept, e.currentTarget.closest(".worktree"))
              }
            >
              {w.kept ? "Stop keeping" : "Keep"}
            </button>
          )
        }
      />
    );
  };

  function sectionFor(name: SectionName) {
    const inside = rows.filter((w) => sectionOf(w) === name);
    const shown = inside.filter(visible);
    const own = shown.filter((w) => rest.includes(w));
    const total = inside.filter((w) => rest.includes(w)).length;
    const picked = own.filter((w) => selected.includes(w)).length;
    const nothing =
      name !== "ready"
        ? "None."
        : project && list?.worktrees.every((w) => w.main)
          ? "This project has no worktree other than its main checkout."
          : "No worktree is ready to clean.";
    return (
      <details
        key={name}
        className="section"
        open={open[name]}
        onToggle={(e) => {
          const { open } = e.currentTarget;
          setOpen((old) => ({ ...old, [name]: open }));
        }}
      >
        <summary>
          <ChevronRight />
          <h2>
            {sections[name]}
            <code>{own.length}</code>
          </h2>
        </summary>
        {!total && !(running && inside.length) && (
          <p className="muted">{nothing}</p>
        )}
        {total > 0 && !shown.length && (
          <p className="muted">No worktree here matches the filter.</p>
        )}
        {shown.length > 0 && (
          <div className="panel">
            {name === "ready" && own.length > 0 && (
              <label className="row worktree">
                <input
                  type="checkbox"
                  ref={(box) => {
                    if (box)
                      box.indeterminate = picked > 0 && picked < own.length;
                  }}
                  checked={picked === own.length}
                  disabled={locked}
                  onChange={(e) => select(own, e.target.checked)}
                />
                <span>Select all {own.length}</span>
              </label>
            )}
            {shown.map(rowOf)}
          </div>
        )}
      </details>
    );
  }

  return (
    <>
      {taskId || pull ? (
        <div className="line mb-3">
          <p>
            Only the worktrees of the {taskId ? "task" : "pull request"}{" "}
            <b>
              {taskId
                ? ([...rows, ...results.map((r) => r.worktree)].find(
                    (w) => w.taskIds?.[0] === taskId,
                  )?.title ?? taskName(taskId))
                : "#" + pull!.split("/").at(-1)}
            </b>
          </p>
          <button
            className="secondary shrink-0"
            onClick={() => (project ? showTab("code") : go("Worktrees"))}
          >
            Show all
          </button>
        </div>
      ) : (
        <p className="muted">
          A worktree is a copy of a project where an agent works. Select the
          ones that you no longer need. Ducky checks each one again before it
          removes it.
        </p>
      )}
      {!taskId && !pull && elsewhere && (!project || elsewhere.isHere) && (
        <div className="line mt-3">
          <p>The result of the last removal is in {elsewhere.name}.</p>
          {elsewhere.hash && (
            <button
              className="secondary shrink-0"
              onClick={() => (location.hash = elsewhere.hash!)}
            >
              Open it
            </button>
          )}
        </div>
      )}
      {sharing.length > 0 && (
        <p className="muted">
          These worktrees are shared with {sharing.join(", ")}, because the
          repository is the same.
        </p>
      )}
      {error && (
        <div className="warning" role="alert">
          Cannot check the worktrees.{" "}
          {error instanceof Refused ? error.message : "Ducky did not answer."}{" "}
          {list && "Showing the last check. "}
          <button disabled={check.isFetching} onClick={() => check.refetch()}>
            Retry
          </button>
        </div>
      )}
      {list?.errors.map(({ project, reason }) => (
        <div key={project + reason} className="warning">
          {project} · {reason}
        </div>
      ))}
      {!list && !error && <Empty>Checking worktrees…</Empty>}
      {list && (Object.keys(sections) as SectionName[]).map(sectionFor)}
      <CleanupBar
        selected={selected}
        hidden={selected.filter((w) => !visible(w)).length}
        sizes={measured?.sizes}
        results={results}
        running={running}
        busy={busy}
        left={left}
        disabled={locked}
        clear={() => select(selected, false)}
        form={form}
        confirm={() => {
          const order = all.map((w) => w.id);
          worktrees.remove({ worktrees: selected, place, order });
        }}
        dismiss={dismiss}
      />
    </>
  );
}

export const worktrees: View<"Worktrees"> = {
  name: "Worktrees",
  icon: GitBranch,
  filter: true,
  hasAddress: true,
  Content: Worktrees,
};

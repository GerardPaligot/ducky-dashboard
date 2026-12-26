import { ChevronRight, GitBranch } from "lucide-react";
import { useState } from "react";
import { CleanupBar } from "../components/CleanupBar.tsx";
import { Empty } from "../components/ui.tsx";
import { WorktreeRow } from "../components/WorktreeRow.tsx";
import { Refused } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { projectHash, worktreeHash } from "../lib/navigation.ts";
import { type View } from "../lib/view.ts";
import {
  belongs,
  canSelect,
  readyWorktrees,
  sectionOf,
  sections,
  sizeText,
  useSizes,
  useWorktreeList,
  type Checked,
  type Result,
  type SectionName,
} from "../lib/worktrees.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import {
  type Worktree,
  type WorktreeList,
  type WorktreePlace,
} from "../../shared/schema/worktrees.ts";
import { taskName } from "../../shared/tasks.ts";

function Worktrees() {
  const { filter, worktreePlace: place } = useDucky();
  return (
    <WorktreeBoard
      key={worktreeHash(place)}
      check={useWorktreeList(true)}
      matches={filter.matches}
      {...place}
    />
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
  const project = data.projects?.find((p) => p.id === projectId);
  const name = projectId
    ? (project?.name ?? "another project")
    : taskId
      ? "the list of a task"
      : pull
        ? "the list of a pull request"
        : "the page Worktrees";
  if (removing)
    return {
      busy: `Ducky is still removing worktrees from ${name}. Wait until it is done.`,
    };
  return {
    result: {
      name: name + (project ? ", in its tab Worktrees" : ""),
      hash: projectId ? project && projectHash(projectId) : worktreeHash(from),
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

// It starts empty, or with the ready ones of a task or a pull request, and ends with the page. A row with
// a result is not selected again.
function useSelection(
  list: WorktreeList | undefined,
  results: Result[],
  place: WorktreePlace,
) {
  const [selection, setSelection] = useState<Selection>();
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

// The row leaves its section, so the focus goes to the one that takes its place.
function focusAfter(row: Element | null) {
  const next =
    row?.nextElementSibling ??
    (row?.previousElementSibling?.matches(".worktree")
      ? row.previousElementSibling
      : undefined);
  const target =
    next?.querySelector<HTMLElement>(".act button:enabled, summary") ??
    row?.closest(".section")?.querySelector<HTMLElement>("summary");
  target?.focus();
}

// The worktrees of one project, one task or one pull request, or all of them.
export function WorktreeBoard({
  check,
  matches,
  project,
  taskId,
  pull,
}: {
  check: Checked;
  matches: (text: string) => boolean;
  project?: LinkedProject;
  taskId?: string;
  pull?: string;
}) {
  const { data, go, report, worktrees } = useDucky();
  const { data: list, error } = check;
  // After a merge, the owner sees why the others stay.
  const [open, setOpen] = useState({ ready: true, look: !!pull, use: !!pull });
  const {
    data: measured,
    isPending,
    isPlaceholderData,
  } = useSizes(open.look || open.use, !!list);
  // The placeholder is an answer without the ones that are not safe.
  const measuring = isPending || isPlaceholderData || measured?.measuring;
  const place: WorktreePlace = { projectId: project?.id, taskId, pull };
  const { order, results, running, dismiss } = worktrees.at(place);
  const { selected, left, select } = useSelection(list, results, place);
  const { busy, result: elsewhere } = useElsewhere(place);
  const sharing = useSharing(project, list?.worktrees);
  const locked = !data.csrf || worktrees.removing;

  const all = list?.worktrees.filter((w) => belongs(w, place)) ?? [];
  // A row with a result stays where it was, whatever a new check says.
  const rest = all.filter((w) => !results.some((r) => r.worktree.id === w.id));
  const rows = [...results.map((r) => r.worktree), ...rest];
  if (results.length) {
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
    const freed = results.find((r) => r.worktree.id === w.id)?.freed;
    const size = freed ?? measured?.sizes[w.id];
    if (typeof size === "number") return sizeText(size);
    return size === undefined && measuring ? "Measuring…" : "Size unknown";
  };
  async function keep(w: Worktree, kept: boolean, row: Element | null) {
    if (kept) select([w], false);
    if (!(await worktrees.keep(w, kept))) return;
    // Unless the owner went on to something else.
    const { activeElement: focused, body } = document;
    if (focused === body || row?.contains(focused)) focusAfter(row);
    report(
      `${kept ? "Kept" : "Not kept any more"}. Find it under ${sections[sectionOf({ ...w, kept })]}.`,
    );
  }

  const rowOf = (w: Worktree) => {
    const section = sectionOf(w);
    const result = results.find((r) => r.worktree.id === w.id);
    const disabled = locked || worktrees.saving.includes(w.id);
    return (
      <WorktreeRow
        key={w.id}
        worktree={w}
        showProject={!project}
        size={sizeOf(w)}
        result={result}
        pick={
          section === "use" ? undefined : !result && canSelect(w) ? (
            <input
              type="checkbox"
              id={w.id}
              checked={selected.includes(w)}
              disabled={disabled}
              onChange={(e) => select([w], e.target.checked)}
            />
          ) : (
            <span />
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
        {!total && !running && <p className="muted">{nothing}</p>}
        {total > 0 && !shown.length && (
          <p className="muted">No worktree here matches the filter.</p>
        )}
        {shown.length > 0 && (
          <div className="panel">
            {name === "ready" && own.length > 0 && (
              <label className="row worktree pick">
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
                ? (rows.find((w) => w.taskIds?.[0] === taskId)?.title ??
                  taskName(taskId))
                : "#" + pull!.split("/").at(-1)}
            </b>
          </p>
          <button
            className="secondary shrink-0"
            onClick={() => go("Worktrees")}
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
      {!project && !taskId && !pull && elsewhere && (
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
        confirm={async () => {
          const order = all.map((w) => w.id);
          // They stay selected when Ducky did not start.
          if (await worktrees.remove({ worktrees: selected, place, order }))
            select(selected, false);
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

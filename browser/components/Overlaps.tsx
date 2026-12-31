import { codeName } from "../../services/index.ts";
import { ChevronRight, SquaresIntersect } from "lucide-react";
import { type Side } from "../../shared/schema/overlaps.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { taskName } from "../../shared/tasks.ts";
import { useDucky } from "../lib/ducky.ts";
import {
  inConflict,
  itemsOf,
  leftOutOf,
  overlapLabel,
  overlapsOf,
  type Seen,
} from "../../shared/state/overlaps.ts";
import {
  ago,
  key,
  label,
  prEntry,
  type Entry,
} from "../../shared/state/work.ts";

// Says with how many other tasks the work of an item conflicts. It is never a reason to
// need the owner.
function OverlapLabel({ entry, data }: { entry: Entry; data: Snapshot }) {
  const text = overlapLabel(entry, data);
  return text ? (
    <span className="overlap-label">
      <SquaresIntersect aria-hidden />
      {text}
    </span>
  ) : null;
}

// Finds what a side is for. A project can lack an item that the overview has.
function useItems() {
  const { data, shown } = useDucky();
  return (side: Side) => {
    const here = itemsOf(side, shown);
    return here.length ? here : itemsOf(side, data);
  };
}

const nameOf = ({ taskIds }: Side) =>
  taskIds.map(taskName).join(", ") || "Another task";

const newer = `Ducky compared its worktree, which is newer than the commit on ${codeName()}.`;

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <>
      <p>{title}</p>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </>
  );
}

function Compared({ seen }: { seen: Seen }) {
  const { at, mine, other, outdated, result } = seen;
  const { data, open } = useDucky();
  const items = useItems()(other);
  const when = ago(at);
  return (
    <li>
      {items.map((entry) => (
        <button
          key={key(entry)}
          className="row relation"
          onClick={() => open(entry)}
        >
          <b>{entry.value.title}</b>
          <code>{entry.kind === "PR" ? label(entry, data) : entry.kind}</code>
          <ChevronRight />
        </button>
      ))}
      {!items.length && <b>{nameOf(other)}</b>}
      {result.kind === "failed" ? (
        <p>Ducky could not compare them. {result.reason}</p>
      ) : (
        <>
          <List title="Files in conflict" items={result.files} />
          <List
            title="Not compared, because the merge needs a program of the repository, which Ducky never runs"
            items={result.skipped}
          />
          {mine.local && <p>For this work, {newer}</p>}
          {other.local && <p>For the other work, {newer}</p>}
        </>
      )}
      <p className="muted">
        {result.kind === "failed" ? "Tried" : "Compared"} {when}.
        {outdated && " A new comparison is on its way."}
      </p>
    </li>
  );
}

// The other tasks that conflict with the work of an item, or that Ducky could not
// compare with it.
export function Overlaps({ entry, data }: { entry: Entry; data: Snapshot }) {
  const list = overlapsOf(entry, data);
  if (!list.length) return null;
  return (
    <section className="overlaps" aria-label="Overlaps">
      <h3>Compared with other tasks</h3>
      <OverlapLabel entry={entry} data={data} />
      <ul>
        {list.map((seen) => (
          <Compared key={seen.mine.item + " " + seen.other.item} seen={seen} />
        ))}
      </ul>
    </section>
  );
}

// What a merge does to the other tasks. It never says that one is safe.
export function MergeOverlaps({ pr }: { pr: PR }) {
  const { data } = useDucky();
  const find = useItems();
  const list = overlapsOf(prEntry(pr), data);
  const leftOut = leftOutOf(pr, data);
  const names = (some: Seen[]) => [
    ...new Set(
      some.flatMap(({ other }) => {
        const items = find(other);
        return items.length ? items.map((e) => e.value.title) : [nameOf(other)];
      }),
    ),
  ];
  const conflicts = names(list.filter(inConflict));
  const unsure = names(list.filter((seen) => !inConflict(seen))).filter(
    (name) => !conflicts.includes(name),
  );
  if (!list.length && !leftOut.length) return null;
  return (
    <div className="overlaps">
      <List
        title="After this merge, these tasks will have conflicts"
        items={conflicts}
      />
      <List
        title="Ducky could not compare everything with these tasks"
        items={unsure}
      />
      {list.some((seen) => seen.mine.local) && (
        <p>
          Ducky compared the worktree of this pull request, which is newer than
          the commit on {codeName()}. The merge leaves out that newer work.
        </p>
      )}
      {list.some((seen) => seen.outdated) && (
        <p className="muted">A new comparison is on its way.</p>
      )}
      {leftOut.map(({ name, count }, i) => (
        <p key={i}>
          Ducky compares the 20 most recent tasks in progress of a project. It
          left out {count === 1 ? "1 task" : count + " tasks"} of {name}.
        </p>
      ))}
    </div>
  );
}

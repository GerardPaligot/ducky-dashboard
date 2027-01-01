import { ArrowRight, ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useDucky } from "../lib/ducky.ts";
import {
  groupLimit,
  waitsSince,
  type Needs,
  type NeedsGroup,
} from "../../shared/state/needs.ts";
import {
  age,
  key,
  type Entry,
  type QueueItem,
} from "../../shared/state/work.ts";
import { StartAnswer } from "./OwnBot.tsx";
import { ProjectIcon } from "./ProjectIcon.tsx";
import { SeenButton } from "./Refusals.tsx";
import { Empty, Status } from "./ui.tsx";

const listed = (names: string[]) => new Intl.ListFormat("en").format(names);

// Shows an item, in its project when it has one. Without an item, it shows all of them.
export type Visit = (projectId?: string, entry?: Entry) => void;

function Row({ item, open }: { item: QueueItem; open: () => void }) {
  const { data } = useDucky();
  const { entry, reason, tone } = item;
  const at = waitsSince(item, data);
  return (
    <>
      <button className="need" onClick={open}>
        <span className="line">
          <Status tone={tone}>{reason}</Status>
          {at && (
            <time
              dateTime={at}
              title={"Since " + new Date(at).toLocaleString()}
            >
              {age(at)}
            </time>
          )}
        </span>
        <span>{entry.value.title}</span>
      </button>
      {entry.kind === "Own" && <StartAnswer {...entry.value} />}
      {entry.kind === "Refused" && <SeenButton {...entry.value} />}
    </>
  );
}

function Group({
  group,
  others,
  visit,
}: {
  group: NeedsGroup;
  // The other projects that have the rest of its items.
  others: string[];
  visit: Visit;
}) {
  const { projectId } = useDucky();
  const { count, items, projects } = group;
  const name = listed(projects.map((p) => p.name));
  // An item of several projects opens in the one on screen.
  const { id } = projects.find((p) => p.id === projectId) ?? projects[0];
  const left = count - items.length;
  return (
    <div role="group" aria-label={name}>
      <h3>
        {projects.map((p) => (
          <ProjectIcon key={p.id} {...p} />
        ))}
        <span>{name}</span>
        <code>{count}</code>
      </h3>
      {items.slice(0, groupLimit).map((item) => (
        <Row
          key={key(item.entry)}
          item={item}
          open={() => visit(id, item.entry)}
        />
      ))}
      {items.length > groupLimit && (
        <button
          className="textbtn"
          aria-label={`Show all ${count} of ${name}`}
          onClick={() => visit(id)}
        >
          Show all <ArrowRight />
        </button>
      )}
      {left > 0 && (
        <p className="muted">
          {left} more {left === 1 ? "is" : "are"} shared with {listed(others)}.
        </p>
      )}
    </div>
  );
}

function Outside({
  outside,
  visit,
  waiting,
}: Pick<Needs, "outside" | "waiting"> & { visit: Visit }) {
  const [shown, setShown] = useState(false);
  const list = useId();
  if (!outside.length && !waiting.length) return null;
  const name = "Not in a project";
  const rows = (items: QueueItem[]) =>
    items.map((item) => (
      <Row
        key={key(item.entry)}
        item={item}
        open={() => visit(undefined, item.entry)}
      />
    ));
  return (
    <div role="group" aria-label={name}>
      <h3>
        {outside.length ? (
          <button
            aria-expanded={shown}
            aria-controls={list}
            onClick={() => setShown(!shown)}
          >
            {shown ? <ChevronDown /> : <ChevronRight />}
            <span>{name}</span>
            <code>{outside.length}</code>
          </button>
        ) : (
          <span>{name}</span>
        )}
      </h3>
      {rows(waiting)}
      <div id={list}>{shown && rows(outside)}</div>
    </div>
  );
}

// Why something can be missing, or that nothing is.
function Note({
  failed,
  needs: { count, unsure },
}: {
  failed: boolean;
  needs: Needs;
}) {
  if (failed)
    return <p className="muted">Ducky does not answer. This can be old.</p>;
  if (unsure.length)
    return (
      <p className="muted">
        {listed(unsure.map((p) => p.name))} may be incomplete, because Ducky
        could not read everything.
      </p>
    );
  return count ? null : <Empty>Nothing needs you now.</Empty>;
}

// What needs the owner in every project. It only opens the items.
export function NeedsYou({
  failed,
  isRead,
  needs,
  note,
  visit,
}: {
  // What can make the reviews in the list old.
  note?: ReactNode;
  failed: boolean;
  // Ducky answered at least once.
  isRead: boolean;
  needs: Needs;
  visit: Visit;
}) {
  const { groups, count } = needs;
  const sharedWith = ({ projects }: NeedsGroup) => [
    ...new Set(
      groups
        .filter((g) => g.projects.length > 1)
        .filter((g) => g.projects.some((p) => p.id === projects[0].id))
        .flatMap((g) => g.projects)
        .filter((p) => p.id !== projects[0].id)
        .map((p) => p.name),
    ),
  ];
  return (
    <div className="needs">
      <h2>
        Needs you
        {isRead && <code>{count}</code>}
      </h2>
      {!isRead ? (
        <Empty>
          {failed ? "Ducky does not answer." : "Reading local sources…"}
        </Empty>
      ) : (
        <>
          <Note failed={failed} needs={needs} />
          {note}
          {groups.map((group) => (
            <Group
              key={group.projects.map((p) => p.id).join(" ")}
              group={group}
              others={sharedWith(group)}
              visit={visit}
            />
          ))}
          <Outside {...needs} visit={visit} />
        </>
      )}
    </div>
  );
}

// Tells a screen reader about each new item once, and leaves the focus where it is.
export function NewNeeds({
  needs: { clicked, groups, keys, unsure, waiting },
  ready,
}: {
  needs: Needs;
  // The page has the last answer of Ducky.
  ready: boolean;
}) {
  // The projects of each item that was said.
  const known = useRef<Map<string, string[]>>(undefined);
  const [{ text, id }, setNews] = useState({ text: "", id: 0 });
  useEffect(() => {
    if (!ready) return;
    const old = known.current;
    // What an incomplete project does not say now is not new once it answers.
    const missing = [...(old ?? [])].filter(([, projects]) =>
      unsure.some((p) => projects.includes(p.id)),
    );
    known.current = new Map<string, string[]>([
      ...missing,
      ...clicked.map((item) => [item, []] as [string, string[]]),
      ...waiting.map(({ entry }) => [key(entry), []] as [string, string[]]),
      ...groups.flatMap(({ items, projects }) =>
        items.map(
          ({ entry }) => [key(entry), projects.map((p) => p.id)] as const,
        ),
      ),
    ]);
    if (!old) return;
    const added = [...groups.flatMap((g) => g.items), ...waiting].filter(
      ({ entry }) => !old.has(key(entry)),
    );
    if (!added.length) return;
    const [{ entry, reason }] = added;
    const text =
      added.length === 1
        ? `New in Needs you. ${reason}. ${entry.value.title}`
        : `${added.length} new items in Needs you.`;
    setNews((last) => ({ text, id: last.id + 1 }));
  }, [
    ready,
    keys.join(" "),
    clicked.join(" "),
    unsure.map((p) => p.id).join(" "),
  ]);
  return (
    <div className="sr-only" aria-live="polite">
      {/* The same words can be about other items. */}
      <span key={id}>{text}</span>
    </div>
  );
}

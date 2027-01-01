import { chooseTools } from "../../shared/services.ts";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, ListChecks } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { type FolderCheck } from "../../shared/schema/folders.ts";
import { codeName, tasksIn } from "../../services/index.ts";
import {
  foundList,
  type FoundList,
  type TaskSource,
} from "../../shared/schema/tasks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import {
  isParentTask,
  isRepositoryList,
  listServices,
  withoutList,
  type Tracker,
} from "../../shared/tasks.ts";
import { useChoices, useClick } from "../lib/clicking.ts";
import { read, Refused, remote } from "../lib/connection.ts";
import { useSettled } from "../lib/settled.ts";
import { Choice } from "./Choice.tsx";
import { ClickNote } from "./ClickNotes.tsx";

// The lines of the part Services, for a new project and for one that is in Ducky.

const listsFound = z.object({ lists: z.array(foundList) });
const placesFound = z.object({
  places: z.array(z.object({ id: z.string(), name: z.string() })),
  chosen: z.string().optional(),
  fixed: z.boolean(),
});

export const toolList = (ids: OrchestratorId[]) =>
  ids.map((id) => orchestratorNames[id]).join(" and ");

const listed = (names: (string | false)[]) =>
  new Intl.ListFormat("en").format(names.filter((name) => name !== false));

// What a project without a service of a role still does.
export const withoutAgents = (has: { list: boolean; code: boolean }) =>
  "Nothing starts an agent." +
  (has.list || has.code
    ? ` You can still read the ${listed([
        has.list && "tasks",
        has.code && "pull requests",
      ])}.`
    : "");

export const withoutTasks = (agents: boolean) =>
  agents
    ? "You write the title and the text of each piece of work. There are no plans of the Chief of Staff."
    : "Without an agent tool, there is no work to write.";

const withoutCode = (on: string) =>
  `The work ends on ${on}, on its own branch, and you merge it. The bots review in Ducky. There is no pull request and no CI.`;

// An empty list is no choice yet.
export type Tools = OrchestratorId[] | "none";

export const toolsIn = (chosen: Tools) => (chosen === "none" ? [] : chosen);

// The service of the tasks. `lost` is the one that went away with the code.
export type Listed = { tracker: Tracker | "none"; lost?: Tracker };

const { label: noList, tracker: own } = tasksIn(withoutList(""));

// The issues of a repository need its code, so they go with it and come back with it.
export function listedWith({ tracker, lost }: Listed, code: boolean): Listed {
  if (!code && tracker !== "none" && isRepositoryList({ tracker }))
    return { tracker: own, lost: tracker };
  return { tracker: code && lost ? lost : tracker };
}

// The tasks of a project, or undefined while the owner must still choose a list. Its own form
// says it for a list that the commands of the owner read.
export function chosenTasks(
  tracker: Tracker,
  list: FoundList | undefined,
  sourceId: string,
): TaskSource | undefined {
  if (tracker === own) return withoutList(sourceId);
  const { commands, lists } = tasksIn({ tracker });
  if (commands) return;
  if (!lists) return { tracker } as TaskSource;
  return list && { tracker, kind: list.kind, id: list.id };
}

export const taskOptions = (repository: string): [Tracker, string][] => [
  ...listServices(repository).map(({ label, tracker }): [Tracker, string] => [
    tracker,
    label,
  ]),
  [own, noList],
];

// Why the tasks moved after a choice of code.
export const LostList = ({ lost }: Pick<Listed, "lost">) =>
  lost && (
    <small role="status" className="waiting">
      The tasks in {tasksIn({ tracker: lost }).label} need the code there too,
      so Tasks is None now.
    </small>
  );

// Without `toggle`, there is nothing to choose.
type Line = { open: boolean; toggle?: () => void };

export function AgentsChoice({
  tools,
  chosen,
  fixed = false,
  notes,
  open,
  toggle,
  onChange,
}: Line & {
  tools: FolderCheck["tools"];
  chosen: Tools;
  // A folder without tasks has every tool that knows it, and needs one.
  fixed?: boolean;
  notes?: ReactNode;
  onChange: (chosen: Tools) => void;
}) {
  const ids = toolsIn(chosen);
  const isNone = chosen === "none";
  const usable = tools.some((t) => ids.includes(t.id) && !t.problem);
  return (
    <Choice
      name="Agents"
      open={open}
      change={toggle}
      text={
        <>
          <b className={isNone || ids.length ? "" : "waiting"}>
            {isNone ? "None" : toolList(ids) || "Choose an agent tool"}
          </b>
          {notes}
        </>
      }
    >
      {tools.map((t) => (
        <label key={t.id}>
          <input
            type="checkbox"
            checked={ids.includes(t.id)}
            // A choice that cannot be made any more can still be undone.
            disabled={
              (fixed && t.known) ||
              (!!t.problem && !t.known && !ids.includes(t.id))
            }
            onChange={(e) =>
              onChange(
                tools
                  .map(({ id }) => id)
                  .filter((id) =>
                    id === t.id ? e.target.checked : ids.includes(id),
                  ),
              )
            }
          />
          <span>
            {orchestratorNames[t.id]}
            {(t.known || t.problem) && (
              <small>
                {[t.known && "Already has this folder.", t.problem]
                  .filter(Boolean)
                  .join(" ")}
              </small>
            )}
          </span>
        </label>
      ))}
      <label>
        <input
          type="checkbox"
          checked={isNone}
          disabled={fixed}
          onChange={(e) => onChange(e.target.checked ? "none" : [])}
        />
        <span>
          None
          {fixed && <small>Choose the tasks of the project first.</small>}
        </span>
      </label>
      {!usable && !isNone && (
        <small role="alert">
          {tools.every((t) => t.problem)
            ? "No agent tool is available now."
            : chooseTools()}
          {!fixed && " You can also choose None."}
        </small>
      )}
    </Choice>
  );
}

// The places of an account at a service that Ducky reads one of. Without a chosen one, no
// list can be searched. A choice that is made for the owner, or that a project uses, needs
// no line.
function usePlaces(tracker: Listed["tracker"], enabled: boolean) {
  const act = useClick();
  const scope = "taskPlace " + tracker;
  const last = useChoices("taskPlace").findLast((c) => c.tracker === tracker);
  const found = useQuery({
    queryKey: ["task-places", tracker],
    enabled,
    retry: false,
    queryFn: ({ signal }) =>
      read(
        "/api/task-places?" + new URLSearchParams({ tracker }),
        placesFound,
        {
          signal,
        },
      ),
    select: (data) => (last ? { ...data, chosen: last.id } : data),
  });
  const { places = [], fixed, chosen } = found.data ?? {};
  const asks = places.length > 1 && !fixed;
  return {
    chosen,
    // The search needs the saved one.
    ready: !enabled || (found.isSuccess && !last && !(asks && !chosen)),
    // Nothing can be searched before the owner does something.
    blocked: found.isError || (asks && !chosen),
    line: (label: string) =>
      found.isError ? (
        <div className="catalog">
          <p role="alert">{found.error.message}</p>
          <button onClick={() => found.refetch()}>Retry</button>
        </div>
      ) : (
        asks && (
          <>
            <select
              aria-label={label}
              value={chosen ?? ""}
              onChange={(e) =>
                act({
                  ...{ kind: "taskPlace", title: label, scope },
                  request: { tracker, id: e.target.value },
                })
              }
            >
              {!chosen && (
                <option value="" disabled>
                  Choose a workspace
                </option>
              )}
              {places.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <ClickNote scope={scope} />
          </>
        )
      ),
  };
}

// A paired device never sees or changes a command.
const isOnlyHere = (tracker: Listed["tracker"]) =>
  remote && tracker !== "none" && !!tasksIn({ tracker }).commands;

export function TasksChoice({
  text,
  options,
  tracker,
  open,
  toggle,
  onTracker,
  onChosen,
  children,
}: Line & {
  text: ReactNode;
  // The form of a list that the commands of the owner read.
  children?: ReactNode;
  options: [Listed["tracker"], string][];
  tracker: Listed["tracker"];
  onTracker: (tracker: Listed["tracker"]) => void;
  onChosen: (list: FoundList) => void;
}) {
  const [query, setQuery] = useState("");
  const term = useSettled(query.trim());
  const change = useRef<HTMLButtonElement>(null);
  const lists = tracker === "none" ? undefined : tasksIn({ tracker }).lists;
  const where = usePlaces(tracker, !!lists?.places && open);
  const search = useQuery<FoundList[] | null>({
    queryKey: ["task-lists", tracker, term, where.chosen],
    enabled: !!lists && open && where.ready,
    retry: false,
    queryFn: ({ signal }) =>
      read(
        "/api/task-lists?" + new URLSearchParams({ tracker, q: term }),
        listsFound,
        { signal },
      ).then(
        ({ lists }) => lists,
        (error) => {
          // Ducky did not understand the text.
          if (error instanceof Refused && error.status === 400) return null;
          throw error;
        },
      ),
  });
  return (
    <Choice
      name="Tasks"
      open={open}
      change={toggle}
      changeRef={change}
      text={text}
    >
      <div className="flex flex-wrap gap-3">
        {options.map(([id, label]) => (
          <label key={id}>
            <input
              type="radio"
              name="tracker"
              checked={tracker === id}
              disabled={isOnlyHere(id)}
              onChange={() => {
                setQuery("");
                onTracker(id);
              }}
            />
            {isOnlyHere(id) ? (
              <span>
                {label}
                <small>Only on the computer of Ducky.</small>
              </span>
            ) : (
              label
            )}
          </label>
        ))}
      </div>
      {children}
      {lists?.places && where.line(lists.places)}
      {lists && !(lists.places && where.blocked) && (
        <>
          <input
            type="search"
            aria-label={lists.label}
            placeholder={lists.placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <small>{lists.hint}</small>
          <div className="catalog" aria-live="polite">
            {term !== query.trim() || search.isPending ? (
              <p>Searching…</p>
            ) : search.isError ? (
              <>
                <p role="alert">{search.error.message}</p>
                <button onClick={() => search.refetch()}>Retry</button>
              </>
            ) : search.data === null ? (
              <p>{lists.invalid}</p>
            ) : !search.data.length ? (
              <p>{lists.unknown}</p>
            ) : (
              search.data.map((p) => (
                <button
                  key={p.id}
                  className="row"
                  onClick={() => {
                    // This row goes away.
                    change.current?.focus();
                    onChosen(p);
                  }}
                >
                  {isParentTask({ tracker, ...p }) ? (
                    <CircleCheck />
                  ) : (
                    <ListChecks />
                  )}
                  <span>
                    <b title={p.name}>{p.name}</b>
                    <small>{lists.kinds[p.kind]}</small>
                  </span>
                  <code>{p.id}</code>
                </button>
              ))
            )}
          </div>
        </>
      )}
    </Choice>
  );
}

export const CodeChoice = ({
  repository,
  chosen,
  notes,
  on,
  open,
  toggle,
  onChange,
}: Line & {
  // Where the project runs.
  on: string;
  // The one of the origin of the folder. Without it, there is nothing to choose.
  repository?: string;
  // Whether the project has it.
  chosen: boolean;
  notes?: ReactNode;
  onChange: (chosen: boolean) => void;
}) => (
  <Choice
    name="Code"
    open={open && !!repository && !!toggle}
    change={repository ? toggle : undefined}
    text={
      <>
        <b>{chosen ? codeName(repository) : "None"}</b>
        {!repository && (
          <small>
            This folder has no origin, or its origin is not on {codeName()}.
          </small>
        )}
        <small>
          {chosen
            ? `${repository}, from the origin of the folder.`
            : withoutCode(on)}
        </small>
        {notes}
      </>
    }
  >
    <div className="flex flex-wrap gap-3">
      {[true, false].map((value) => (
        <label key={String(value)}>
          <input
            type="radio"
            name="code"
            checked={chosen === value}
            onChange={() => onChange(value)}
          />
          {value ? codeName(repository) : "None"}
        </label>
      ))}
    </div>
  </Choice>
);

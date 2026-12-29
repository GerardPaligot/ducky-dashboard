import { chooseTools } from "../../shared/services.ts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CircleCheck, ListChecks } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { type FolderCheck } from "../../shared/schema/folders.ts";
import { appId } from "../../shared/schema/services.ts";
import { codeName, crashServices, tasksIn } from "../../services/index.ts";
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
import { read, Refused, send } from "../lib/connection.ts";
import { useSettled } from "../lib/settled.ts";
import { Choice } from "./Choice.tsx";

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
  `Nothing starts an agent. You can still read the ${listed([
    has.list && "tasks",
    has.code && "pull requests",
    "crashes",
  ])}.`;

export const withoutTasks = (agents: boolean) =>
  agents
    ? "You write the title and the text of each piece of work. There are no plans of the Chief of Staff."
    : "Without an agent tool, there is no work to write.";

const withoutCode =
  "The work ends on this Mac, on its own branch, and you merge it. The bots review in Ducky. There is no pull request and no CI.";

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

// The tasks of a project, or undefined while the owner must still choose a list.
export function chosenTasks(
  tracker: Tracker,
  list: FoundList | undefined,
  sourceId: string,
): TaskSource | undefined {
  if (tracker === own) return withoutList(sourceId);
  if (!tasksIn({ tracker }).lists) return { tracker };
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
  });
  const choice = useMutation({
    mutationFn: (id: string) => send("/api/task-places", { tracker, id }),
    // Also after a failure, because another page can have chosen.
    onSettled: () => found.refetch(),
  });
  const { places = [], fixed, chosen: given } = found.data ?? {};
  // One that the account lost is no choice any more.
  const chosen =
    !places.length || places.some((p) => p.id === given) ? given : undefined;
  const asks = places.length > 1 && !(chosen && fixed);
  return {
    chosen,
    ready:
      !enabled || (found.isSuccess && !choice.isPending && !(asks && !chosen)),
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
              value={(choice.isPending && choice.variables) || chosen || ""}
              onChange={(e) => choice.mutate(e.target.value)}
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
            {choice.isError && (
              <small role="alert">{choice.error.message}</small>
            )}
          </>
        )
      ),
  };
}

export function TasksChoice({
  text,
  options,
  tracker,
  open,
  toggle,
  onTracker,
  onChosen,
}: Line & {
  text: ReactNode;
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
              onChange={() => {
                setQuery("");
                onTracker(id);
              }}
            />
            {label}
          </label>
        ))}
      </div>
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
  open,
  toggle,
  onChange,
}: Line & {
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
            : withoutCode}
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

// The app that the owner typed, or undefined for a project without crashes.
export type Crashes = string | undefined;

export const crashesReady = (crashes: Crashes) =>
  crashes === undefined || appId.safeParse(crashes.trim()).success;

export function CrashesChoice({
  value,
  open,
  toggle,
  onChange,
}: Line & { value: Crashes; onChange: (value: Crashes) => void }) {
  const app = value?.trim();
  const [{ example, name }] = crashServices();
  const wrong = !!app && !crashesReady(app);
  return (
    <Choice
      name="Crashes"
      open={open}
      change={toggle}
      text={
        value === undefined ? (
          <b>None</b>
        ) : (
          <>
            <b>{name}</b>
            <small className={app && !wrong ? "" : "waiting"}>
              {app && !wrong ? app : "Enter the ID of the app."}
            </small>
          </>
        )
      }
    >
      <div className="flex flex-wrap gap-3">
        {(
          [
            ["None", undefined],
            [name, value ?? ""],
          ] as const
        ).map(([label, next]) => (
          <label key={label}>
            <input
              type="radio"
              name="crashes"
              checked={(value === undefined) === (next === undefined)}
              onChange={() => onChange(next)}
            />
            {label}
          </label>
        ))}
      </div>
      {value !== undefined && (
        <>
          <input
            aria-label="ID of the app"
            aria-invalid={wrong}
            placeholder={example}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
          {wrong ? (
            <small role="alert">
              This is not the ID of an app. It looks like {example}.
            </small>
          ) : (
            <small>
              Ducky checks that it can read this app before it saves.
            </small>
          )}
        </>
      )}
    </Choice>
  );
}

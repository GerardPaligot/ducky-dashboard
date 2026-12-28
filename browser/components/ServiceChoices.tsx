import { useQuery } from "@tanstack/react-query";
import { CircleCheck, ListChecks } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { type FolderCheck } from "../../shared/schema/folders.ts";
import { appId } from "../../shared/schema/services.ts";
import { asanaSource, type AsanaSource } from "../../shared/schema/tasks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { type Tracker } from "../../shared/tasks.ts";
import { read, Refused } from "../lib/connection.ts";
import { useSettled } from "../lib/settled.ts";
import { Choice } from "./Choice.tsx";

// The lines of the part Services, for a new project and for one that is in Ducky.

const projectsFound = z.object({ projects: z.array(asanaSource) });

export const toolList = (ids: OrchestratorId[]) =>
  ids.map((id) => orchestratorNames[id]).join(" and ");

type Line = { open: boolean; toggle: () => void };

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
  chosen: OrchestratorId[];
  // A folder without tasks has every tool that knows it.
  fixed?: boolean;
  notes?: ReactNode;
  onChange: (chosen: OrchestratorId[]) => void;
}) {
  const usable = tools.some((t) => chosen.includes(t.id) && !t.problem);
  return (
    <Choice
      name="Agents"
      open={open}
      change={toggle}
      text={
        <>
          <b>{toolList(chosen) || "None"}</b>
          {notes}
        </>
      }
    >
      {tools.map((t) => (
        <label key={t.id}>
          <input
            type="checkbox"
            checked={chosen.includes(t.id)}
            // A choice that cannot be made any more can still be undone.
            disabled={
              (fixed && t.known) ||
              (!!t.problem && !t.known && !chosen.includes(t.id))
            }
            onChange={(e) =>
              onChange(
                tools
                  .map(({ id }) => id)
                  .filter((id) =>
                    id === t.id ? e.target.checked : chosen.includes(id),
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
      {!usable && (
        <small role="alert">
          {tools.every((t) => t.problem)
            ? "No agent tool is available now."
            : "Choose Paseo, Orca or both."}
        </small>
      )}
    </Choice>
  );
}

export function TasksChoice<T extends Tracker | "none">({
  text,
  options,
  tracker,
  open,
  toggle,
  onTracker,
  onChosen,
}: Line & {
  text: ReactNode;
  options: readonly (readonly [T, string])[];
  tracker: T;
  onTracker: (tracker: T) => void;
  onChosen: (source: AsanaSource) => void;
}) {
  const [query, setQuery] = useState("");
  const term = useSettled(query.trim());
  const change = useRef<HTMLButtonElement>(null);
  const search = useQuery<AsanaSource[] | null>({
    queryKey: ["asana-projects", term],
    enabled: tracker === "asana" && open,
    retry: false,
    queryFn: ({ signal }) =>
      read("/api/asana-projects?q=" + encodeURIComponent(term), projectsFound, {
        signal,
      }).then(
        ({ projects }) => projects,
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
      {tracker === "asana" && (
        <>
          <input
            type="search"
            aria-label="Asana project or parent task"
            placeholder="Project name, Asana URL or ID…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <small>
            Search projects by name or paste a project or task URL or ID.
          </small>
          <div className="catalog" aria-live="polite">
            {term !== query.trim() || search.isPending ? (
              <p>Searching…</p>
            ) : search.isError ? (
              <>
                <p role="alert">{search.error.message}</p>
                <button onClick={() => search.refetch()}>Retry</button>
              </>
            ) : search.data === null ? (
              <p>
                Check the link. Paste an Asana project or task URL or a numeric
                ID.
              </p>
            ) : !search.data.length ? (
              <p>
                No match. Check the ID or link and your access to this Asana
                workspace.
              </p>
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
                  {p.asanaKind === "task" ? <CircleCheck /> : <ListChecks />}
                  <span>
                    <b title={p.name}>{p.name}</b>
                    <small>
                      {p.asanaKind === "task" ? "Parent task" : "Project"}
                    </small>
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

// Nothing to choose, because the folder says it.
export const CodeChoice = ({ repository }: { repository: string }) => (
  <Choice
    name="Code"
    text={
      <>
        <b>GitHub</b>
        <small>{repository}, from the origin of the folder.</small>
      </>
    }
  />
);

// The app that the owner typed, or undefined for a project without Play Console.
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
            <b>Play Console</b>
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
            ["Play Console", value ?? ""],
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
            placeholder="com.example.app"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
          {wrong ? (
            <small role="alert">
              This is not the ID of an app. It looks like com.example.app.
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

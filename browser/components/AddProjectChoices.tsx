import { Dialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, ListChecks } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import {
  OrchestratorSelect,
  firstOrchestrator,
} from "./OrchestratorSelect.tsx";
import { demoMode, read, Refused } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useSettled } from "../lib/settled.ts";
import { type FolderCheck } from "../../shared/schema/folders.ts";
import { workspaceTitle } from "../../shared/schema/projects.ts";
import {
  asanaSource,
  type AsanaSource,
  type TaskSource,
} from "../../shared/schema/tasks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import {
  sameSource,
  shortName,
  suggestedTracker,
  type Tracker,
} from "../../shared/tasks.ts";

const projectsFound = z.object({ projects: z.array(asanaSource) });

const names = (ids: OrchestratorId[]) =>
  ids.map((id) => orchestratorNames[id]).join(" and ");

type Place = "main" | "new" | "existing";

// The tools, the tasks and the workspace of a folder that Ducky checked. A new check
// of the same folder changes no choice.
export function AddProjectChoices({
  folder,
  busy,
  failure,
  onChange,
  onSubmit,
}: {
  folder: FolderCheck;
  busy: boolean;
  failure?: string;
  onChange: () => void;
  onSubmit: (request: object) => void;
}) {
  const { data } = useDucky();
  const { repository, links, workspaces } = folder;
  // The overview is newer than the check when a tool stops answering.
  const tools = folder.tools.map((t) => ({
    ...t,
    problem: data.errors[t.id] ?? t.problem,
  }));
  const [wanted, setWanted] = useState<OrchestratorId[]>(() => {
    const open = tools.filter((t) => !t.problem).map((t) => t.id);
    return tools.some((t) => t.known) || !open.length
      ? []
      : [firstOrchestrator(open)];
  });
  const missing = tools.filter((t) => !t.known && wanted.includes(t.id));
  const adding = missing.map((t) => t.id);
  const usable = tools
    .filter((t) => (t.known || adding.includes(t.id)) && !t.problem)
    .map((t) => t.id);
  // A project that was only disabled keeps its link.
  const [kept] = useState(() =>
    folder.enabled ? undefined : links.find((l) => !l.gone),
  );
  const [tracker, setTracker] = useState<Tracker>(
    kept?.tasks.tracker ?? suggestedTracker(repository),
  );
  const [chosen, setChosen] = useState<AsanaSource | undefined>(() =>
    kept?.tasks.tracker === "asana"
      ? { id: kept.tasks.id, name: kept.name, asanaKind: kept.tasks.kind }
      : undefined,
  );
  const [query, setQuery] = useState("");
  const term = useSettled(query.trim());
  const [name, setName] = useState(
    tracker === "github" ? shortName(repository) : "",
  );
  const free = workspaces.filter(
    (w) => !links.some((l) => l.workspaceId === w.id),
  );
  const others = free.filter((w) => w.id !== folder.id);
  const tasks: TaskSource | undefined =
    tracker === "github"
      ? { tracker }
      : chosen && { tracker, kind: chosen.asanaKind, id: chosen.id };
  const linked = tasks && links.find((l) => sameSource(l.tasks, tasks));
  // Linking the same tasks again can use the place that they had.
  const mainFree = !links.some(
    (l) => l.workspaceId === folder.id && !(l === linked && l.gone),
  );
  const [placed, setPlace] = useState<Place>("main");
  // Other tasks can have the main checkout.
  const place = placed === "main" && !mainFree ? "new" : placed;
  const [workspace, setWorkspace] = useState("");
  // Until the owner chooses, the tool of the worktree follows the tools above.
  const [picked, setPicked] = useState<OrchestratorId>();
  const builder = picked ?? firstOrchestrator(usable);
  const search = useQuery<AsanaSource[] | null>({
    queryKey: ["asana-projects", term],
    enabled: tracker === "asana" && !chosen,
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
  const alive = linked && !linked.gone ? linked : undefined;
  const conflict =
    // The other tool can still get a project that has these tasks.
    alive && folder.enabled && !adding.length
      ? tracker === "github"
        ? "The GitHub Issues of this project are already linked."
        : "This Asana source is already linked in this project."
      : !alive &&
          place === "new" &&
          workspaces.some((w) => w.name === name.trim())
        ? "Use the existing workspace or enter a new name."
        : !alive &&
            place === "new" &&
            name.trim() &&
            !workspaceTitle.safeParse(name).success
          ? "Enter a workspace name of 120 characters at most that does not start with a hyphen."
          : undefined;
  const silent = missing.filter((t) => t.problem);
  const ready =
    !!tasks &&
    !conflict &&
    !silent.length &&
    !!usable.length &&
    (!!alive ||
      (place === "main"
        ? mainFree
        : place === "new"
          ? !!name.trim() && usable.includes(builder)
          : others.some((w) => w.id === workspace)));
  function choose(next: Tracker) {
    setTracker(next);
    setChosen(undefined);
    setQuery("");
    setName(next === "github" ? shortName(repository) : "");
    onChange();
  }
  const submit = () =>
    onSubmit({
      sourceId: folder.id,
      tasks,
      orchestrators: adding,
      ...(alive
        ? { workspaceId: alive.workspaceId }
        : place === "new"
          ? { workspaceName: name.trim(), orchestrator: builder }
          : { workspaceId: place === "main" ? folder.id : workspace }),
    });
  const steps = [
    ...(adding.length ? [`Adds ${folder.id} to ${names(adding)}.`] : []),
    ...(folder.enabled ? [] : ["Enables the project in Ducky."]),
    alive
      ? `Keeps its link with the workspace ${alive.workspaceName}.`
      : place === "main"
        ? "Links the tasks to the main checkout" +
          // Orca always shows the main checkout. Paseo needs a workspace for it.
          (workspaces.some((w) => w.id === folder.id) || usable.includes("orca")
            ? "."
            : ", and opens it as a workspace in Paseo.")
        : place === "existing"
          ? "Links the tasks to the workspace that you select."
          : `Creates a Git worktree from origin/HEAD with ${orchestratorNames[builder]}, which may run the repository’s workspace setup. Links the tasks to it.`,
  ];
  return (
    <>
      <fieldset disabled={busy}>
        <small>GitHub · {repository}</small>
        <small>{folder.id}</small>
        <div className="label">2 · Agent tools</div>
        {tools.map((t) => (
          <label key={t.id}>
            <input
              type="checkbox"
              checked={t.known || wanted.includes(t.id)}
              // A choice that cannot be made any more can still be undone.
              disabled={t.known || (!!t.problem && !wanted.includes(t.id))}
              onChange={(e) => {
                setWanted(
                  e.target.checked
                    ? [...wanted, t.id]
                    : wanted.filter((id) => id !== t.id),
                );
                onChange();
              }}
            />
            <span>
              {orchestratorNames[t.id]}
              {(t.known || t.problem) && (
                <small>
                  {[t.known && "Already has this project.", t.problem]
                    .filter(Boolean)
                    .join(" ")}
                </small>
              )}
            </span>
          </label>
        ))}
        {!usable.length && (
          <small role="alert">
            {tools.every((t) => t.problem)
              ? "No agent tool is available now."
              : "Choose Paseo, Orca or both."}
          </small>
        )}
        <div className="label">3 · Tasks</div>
        <div className="flex flex-wrap gap-3">
          {(["asana", "github"] as const).map((id) => (
            <label key={id}>
              <input
                type="radio"
                name="tracker"
                checked={tracker === id}
                onChange={() => choose(id)}
              />
              {id === "asana" ? "Asana" : "GitHub Issues"}
            </label>
          ))}
        </div>
        {tracker === "github" ? (
          <small>
            Issues of {repository}. Everyone who can see the repository can read
            them.
          </small>
        ) : chosen ? (
          <button
            className="line w-full"
            onClick={() => {
              setChosen(undefined);
              onChange();
            }}
          >
            <span className="text-left">
              <b>{chosen.name}</b>
              <small>
                {chosen.asanaKind === "task"
                  ? "Parent task · All subtasks"
                  : "Project · Tasks and subtasks"}
              </small>
            </span>
            <span>Change</span>
          </button>
        ) : (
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
                <button onClick={() => search.refetch()}>
                  Asana unavailable. Retry
                </button>
              ) : search.data === null ? (
                <p>
                  Check the link. Paste an Asana project or task URL or a
                  numeric ID.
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
                      setChosen(p);
                      setName(p.name);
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
        {tasks && !alive && (
          <>
            <div className="label">4 · Workspace</div>
            <div className="flex flex-wrap gap-3">
              {(
                [
                  ["main", "Use main checkout", mainFree],
                  ["new", "Create worktree", true],
                  ["existing", "Use existing workspace", !!others.length],
                ] as const
              ).map(
                ([id, label, offered]) =>
                  offered && (
                    <label key={id}>
                      <input
                        type="radio"
                        name="place"
                        checked={place === id}
                        onChange={() => setPlace(id)}
                      />
                      {label}
                    </label>
                  ),
              )}
            </div>
            {place === "existing" && (
              <select
                aria-label="Workspace"
                value={workspace}
                onChange={(e) => setWorkspace(e.target.value)}
              >
                <option value="">Select a workspace</option>
                {others.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            )}
            {place === "new" && (
              <>
                <input
                  aria-label="Workspace name"
                  maxLength={120}
                  placeholder="Workspace name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                {(usable.length > 1 || !usable.includes(builder)) && (
                  <OrchestratorSelect
                    options={usable}
                    value={builder}
                    onChange={setPicked}
                  />
                )}
              </>
            )}
          </>
        )}
        {conflict ? (
          <p role="alert" className="waiting">
            {conflict}
          </p>
        ) : (
          tasks && (
            <div className="add-steps">
              <b>
                {demoMode
                  ? "What Ducky will do (demo only)"
                  : "What Ducky will do"}
              </b>
              <ul>
                {steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ul>
              <small>
                It starts no agent and changes no file of the project.
              </small>
            </div>
          )
        )}
        {silent.map((t) => (
          <p key={t.id} role="alert" className="waiting">
            {t.problem} Wait for {orchestratorNames[t.id]}, or do not add the
            project there.
          </p>
        ))}
        {failure && (
          <p role="alert" className="failed">
            {failure}
          </p>
        )}
      </fieldset>
      <div className="line mt-5">
        <Dialog.Close disabled={busy}>Cancel</Dialog.Close>
        <button className="primary" disabled={busy || !ready} onClick={submit}>
          {busy ? "Adding…" : failure ? "Try again" : "Add to Ducky"}
        </button>
      </div>
    </>
  );
}

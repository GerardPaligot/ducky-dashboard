import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CircleCheck, ListChecks, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import {
  OrchestratorSelect,
  firstOrchestrator,
} from "../components/OrchestratorSelect.tsx";
import { save } from "../lib/connection.ts";
import { demoAsanaSearch } from "../lib/demo.ts";
import { type ConfigProps } from "../pages/Settings.tsx";
import {
  type DuckyProject,
  type SourceProject,
} from "../../shared/schema/projects.ts";
import {
  asanaSource,
  type AsanaSource,
  type TaskSource,
} from "../../shared/schema/tasks.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import {
  sameSource,
  shortName,
  suggestedTracker,
  type Tracker,
} from "../../shared/tasks.ts";

export function NewProject({
  data,
  simulate,
  saved,
  options,
}: { options: SourceProject[] } & ConfigProps) {
  const [visible, setVisible] = useState(false);
  const [tracker, setTracker] = useState<Tracker>("asana");
  const [chosen, setChosen] = useState<AsanaSource>();
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [name, setName] = useState("");
  const [existing, setExisting] = useState(false);
  const [workspace, setWorkspace] = useState("");
  const [orchestrator, setTool] = useState(() =>
    firstOrchestrator(!!simulate, options[0].orchestrators),
  );
  const source = options.find((p) => p.id === sourceId);
  const tools = source?.orchestrators ?? [];
  const available =
    source?.workspaces.filter(
      (w) =>
        !data.projects?.some(
          (p) => p.sourceId === source.id && p.workspaceId === w.id,
        ),
    ) ?? [];
  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const search = useQuery<AsanaSource[] | null>({
    queryKey: ["asana-projects", term],
    enabled: visible && tracker === "asana" && !chosen,
    retry: false,
    queryFn: async ({ signal }) => {
      if (simulate) return demoAsanaSearch(term);
      const r = await fetch(
        "/api/asana-projects?q=" + encodeURIComponent(term),
        { signal },
      );
      if (r.status === 400) return null;
      if (!r.ok) throw new Error("Cannot search Asana.");
      return asanaSource.array().parse((await r.json()).projects);
    },
  });
  const tasks: TaskSource | undefined =
    tracker === "github"
      ? { tracker }
      : chosen && { tracker, kind: chosen.asanaKind, id: chosen.id };
  const selected = available.find((w) => w.id === workspace);
  const mutation = useMutation<DuckyProject, Error>({
    mutationFn: async () => {
      if (!source?.repository || !tasks)
        throw new Error("Choose a project and its tasks.");
      if (simulate) {
        const w = selected ?? { id: crypto.randomUUID(), name: name.trim() };
        const project = {
          id: crypto.randomUUID(),
          sourceId,
          workspaceId: w.id,
          workspaceName: w.name,
          tasks,
          name: chosen?.name ?? shortName(source.repository),
          repository: source.repository,
        };
        simulate((old) => ({
          ...old,
          projects: [...(old.projects ?? []), project],
          sources: old.sources?.map((p) =>
            p.id === sourceId && !selected
              ? {
                  ...p,
                  workspaceCount: p.workspaceCount + 1,
                  workspaces: [...p.workspaces, w],
                }
              : p,
          ),
        }));
        return project;
      }
      return (
        await save("/api/projects", data.csrf, {
          sourceId,
          tasks,
          ...(existing
            ? { workspaceId: workspace }
            : { workspaceName: name.trim(), orchestrator }),
        })
      ).project;
    },
    onSuccess: saved,
  });
  const busy = mutation.isPending;
  const conflict = data.projects?.some(
    (p) => p.sourceId === sourceId && tasks && sameSource(p.tasks, tasks),
  )
    ? tracker === "github"
      ? "The GitHub Issues of this project are already linked."
      : "This Asana source is already linked in this project."
    : !existing && source?.workspaces.some((w) => w.name === name.trim())
      ? "Use the existing workspace or enter a new name."
      : undefined;
  function choose(next: Tracker, repository = source?.repository) {
    setTracker(next);
    setChosen(undefined);
    setQuery("");
    setTerm("");
    setName(next === "github" && repository ? shortName(repository) : "");
    mutation.reset();
  }
  function chooseSource(next: SourceProject) {
    setSourceId(next.id);
    setTool(firstOrchestrator(!!simulate, next.orchestrators));
    setWorkspace("");
    setExisting(false);
    choose(suggestedTracker(next.repository ?? ""), next.repository);
  }
  return (
    <Dialog.Root
      open={visible}
      onOpenChange={(value) => {
        if (busy) return;
        if (value) chooseSource(options[0]);
        setVisible(value);
      }}
    >
      <Dialog.Trigger className="primary">
        <Plus />
        New project
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="backdrop" />
        <Dialog.Popup className="popup project-form">
          <Dialog.Title>New project</Dialog.Title>
          <fieldset disabled={busy}>
            <div className="label">1 · Project</div>
            <select
              aria-label="Project"
              value={sourceId}
              onChange={(e) =>
                chooseSource(options.find((p) => p.id === e.target.value)!)
              }
            >
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <small>GitHub · {source?.repository ?? "Unavailable"}</small>
            <div className="label">2 · Tasks</div>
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
                Issues of {source?.repository}. Everyone who can see the
                repository can read them.
              </small>
            ) : chosen ? (
              <button
                className="line w-full"
                onClick={() => {
                  setChosen(undefined);
                  mutation.reset();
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
                      No match. Check the ID or link and your access to this
                      Asana workspace.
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
                        {p.asanaKind === "task" ? (
                          <CircleCheck />
                        ) : (
                          <ListChecks />
                        )}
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
            {tasks && (
              <>
                <div className="label">3 · Workspace</div>
                <div className="flex flex-wrap gap-3">
                  <label>
                    <input
                      type="radio"
                      name="mode"
                      checked={!existing}
                      onChange={() => {
                        setExisting(false);
                        setWorkspace("");
                      }}
                    />
                    Create workspace
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="mode"
                      checked={existing}
                      onChange={() => setExisting(true)}
                    />
                    Use existing workspace
                  </label>
                </div>
                {existing ? (
                  <>
                    <select
                      aria-label="Workspace"
                      value={workspace}
                      onChange={(e) => setWorkspace(e.target.value)}
                    >
                      <option value="">
                        {available.length
                          ? "Select a workspace"
                          : "No unlinked workspaces"}
                      </option>
                      {available.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                    <small>
                      Ducky saves this link locally. Existing files and agents
                      stay unchanged.
                    </small>
                  </>
                ) : (
                  <>
                    <input
                      aria-label="Workspace name"
                      maxLength={120}
                      placeholder="Workspace name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                    {(tools.length > 1 || !tools.includes(orchestrator)) && (
                      <OrchestratorSelect
                        options={tools}
                        value={orchestrator}
                        onChange={setTool}
                      />
                    )}
                    <small>
                      {simulate ? "Demo only. " : ""}Creates a Git worktree from
                      origin/HEAD without starting an agent.{" "}
                      {orchestratorNames[orchestrator]} may run the repository’s
                      workspace setup.
                    </small>
                  </>
                )}
                {conflict && (
                  <p role="alert" className="waiting">
                    {conflict}
                  </p>
                )}
                {mutation.isError && (
                  <p role="alert" className="failed">
                    {mutation.error.message}
                  </p>
                )}
              </>
            )}
          </fieldset>
          <div className="line mt-5">
            <Dialog.Close disabled={busy}>Cancel</Dialog.Close>
            {tasks && (
              <button
                className="primary"
                disabled={
                  busy ||
                  !!conflict ||
                  !source?.repository ||
                  (existing
                    ? !selected
                    : !name.trim() || !tools.includes(orchestrator))
                }
                onClick={() => mutation.mutate()}
              >
                {busy
                  ? "Saving…"
                  : existing
                    ? "Import project"
                    : "Create project"}
              </button>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

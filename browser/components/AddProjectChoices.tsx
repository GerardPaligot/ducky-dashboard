import { useQuery } from "@tanstack/react-query";
import { CircleCheck, ListChecks } from "lucide-react";
import { useRef, useState } from "react";
import { z } from "zod";
import { Choice } from "./Choice.tsx";
import { CopyAlerts } from "./CopiedBots.tsx";
import {
  OrchestratorSelect,
  firstOrchestrator,
} from "./OrchestratorSelect.tsx";
import { TeamLine, useTeamLine } from "./TeamLine.tsx";
import { read, Refused } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Places } from "../lib/team.ts";
import { type Adding } from "../panels/AddProject.tsx";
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
  sourceLink,
  suggestedTracker,
  type Tracker,
} from "../../shared/tasks.ts";

const projectsFound = z.object({ projects: z.array(asanaSource) });

const names = (ids: OrchestratorId[]) =>
  ids.map((id) => orchestratorNames[id]).join(" and ");

const moves = {
  inside: "The folder that you chose is inside this repository.",
  worktree: "The folder that you chose is a worktree of this repository.",
};

type Place = "main" | "new" | "existing";

// What Ducky will do with a folder that it checked. A new check of the same folder
// changes no choice.
export function AddProjectChoices({
  folder,
  arrive,
  busy,
  failure,
  held,
  landed,
  onChange,
  onDone,
  onLeave,
  onSubmit,
}: {
  folder: FolderCheck;
  arrive: (step: HTMLElement | null) => void;
  busy: boolean;
  failure?: string;
  // What was there when the form was sent, until Ducky refuses it.
  held?: Places;
  // The project is in Ducky, and only the copy of its bots is left.
  landed: boolean;
  onChange: () => void;
  onDone: () => void;
  // Returns to the list of folders.
  onLeave: () => void;
  onSubmit: (adding: Adding) => void;
}) {
  const { close, data } = useDucky();
  const { added, links, repository, workspaces } = folder;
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
  const known = tools.filter((t) => t.known).map((t) => t.id);
  // Ducky took a tool because none had the folder. When one has it after all, only
  // the owner can want another one.
  const [decided, setDecided] = useState(false);
  if (!decided && known.length && wanted.length) setWanted([]);
  const missing = tools.filter((t) => !t.known && wanted.includes(t.id));
  const adding = missing.map((t) => t.id);
  const usable = tools
    .filter((t) => (t.known || adding.includes(t.id)) && !t.problem)
    .map((t) => t.id);
  const kept = links.filter((l) => !l.gone);
  const [tracker, setTracker] = useState<Tracker | "none">(() => {
    // The links of a removed project come back. Without a tool, the project needs
    // one, not more tasks.
    if (added ? !known.length : kept.length) return "none";
    return kept.some((l) => l.tasks.tracker === "github")
      ? "asana"
      : suggestedTracker(repository);
  });
  const [chosen, setChosen] = useState<AsanaSource>();
  const [query, setQuery] = useState("");
  const term = useSettled(query.trim());
  const [name, setName] = useState(shortName(repository));
  const tasks: TaskSource | undefined =
    tracker === "github"
      ? { tracker }
      : tracker === "asana" && chosen
        ? { tracker, kind: chosen.asanaKind, id: chosen.id }
        : undefined;
  const linked = tasks && links.find((l) => sameSource(l.tasks, tasks));
  // Linking the same tasks again can use the place that they had.
  const mainFree = !links.some(
    (l) => l.workspaceId === folder.id && !(l === linked && l.gone),
  );
  const others = workspaces.filter(
    (w) => w.id !== folder.id && !links.some((l) => l.workspaceId === w.id),
  );
  const [placed, setPlace] = useState<Place>("main");
  // Other tasks can have the main checkout.
  const place = placed === "main" && !mainFree ? "new" : placed;
  const [workspace, setWorkspace] = useState("");
  // Until the owner chooses, the tool of the worktree follows the tools above.
  const [picked, setPicked] = useState<OrchestratorId>();
  const builder = picked ?? firstOrchestrator(usable);

  // What the owner opened or closed. The rest is open when it needs a choice.
  const [opened, setOpened] = useState<{
    tools?: boolean;
    tasks?: boolean;
    workspace?: boolean;
    bots?: boolean;
  }>(added && tracker !== "none" ? { tasks: true } : {});
  const open = {
    tools: !usable.length,
    tasks: tracker === "asana" && !chosen,
    workspace: !mainFree,
    bots: false,
    ...opened,
  };
  const team = useTeamLine({ folder, held, failure });
  // It stays open once the owner solved the problem.
  if (team.copying && team.copy.stuck && !open.bots)
    setOpened({ ...opened, bots: true });
  const toggle = (id: keyof typeof open) =>
    setOpened({ ...opened, [id]: !open[id] });
  const tasksChange = useRef<HTMLButtonElement>(null);

  const search = useQuery<AsanaSource[] | null>({
    queryKey: ["asana-projects", term],
    enabled: tracker === "asana" && open.tasks,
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
  const alive = !!linked && !linked.gone;
  const conflict = alive
    ? tracker === "github"
      ? "The GitHub Issues of this project are already linked."
      : "This Asana source is already linked in this project."
    : !tasks || place !== "new"
      ? undefined
      : workspaces.some((w) => w.name === name.trim())
        ? "Use the existing workspace or enter a new name."
        : name.trim() && !workspaceTitle.safeParse(name).success
          ? "Enter a workspace name of 120 characters at most that does not start with a hyphen."
          : undefined;
  const silent = missing.filter((t) => t.problem);
  const teamReady = !team.checking && (!team.copying || team.copy.ready);
  const ready =
    teamReady &&
    !conflict &&
    !silent.length &&
    !!usable.length &&
    (tasks
      ? place === "main" ||
        (place === "new"
          ? !!name.trim() && usable.includes(builder)
          : others.some((w) => w.id === workspace))
      : tracker === "none" && (!added || adding.length > 0 || team.copying));
  function choose(next: typeof tracker) {
    setTracker(next);
    setChosen(undefined);
    setQuery("");
    setName(shortName(repository));
    onChange();
  }
  const submit = () => {
    setDecided(true);
    // The check that runs after a failure must not choose again.
    team.choose(team.start);
    onSubmit({
      request: {
        sourceId: folder.id,
        orchestrators: adding,
        ...(tasks && {
          tasks,
          ...(place === "new"
            ? { workspaceName: name.trim(), orchestrator: builder }
            : { workspaceId: place === "main" ? folder.id : workspace }),
        }),
      },
      copy: team.copying ? team.copy.request : undefined,
      places: data,
    });
  };
  const sourceName = (tasks: TaskSource) =>
    sourceLink({ tasks, repository }).label;
  const noTasks = kept.length ? "No other tasks" : "No tasks for now";
  // Orca always shows the main checkout. Paseo needs a workspace for it.
  const opens =
    !workspaces.some((w) => w.id === folder.id) && !usable.includes("orca");
  // The two forms below have the same keys, so what the owner chose for each bot stays
  // when the project is added and its copy fails.
  const teamLine = (
    <TeamLine
      key="team"
      line={team}
      tools={usable}
      open={open.bots}
      toggle={() => toggle("bots")}
      onChange={onChange}
    />
  );
  if (landed)
    return (
      <>
        <p role="status">
          <b>{repository}</b> is in Ducky.
          {team.copying && !busy && " Its bots were not copied."}
        </p>
        <fieldset key="form" disabled={busy}>
          {teamLine}
          {(team.copying || team.copy.arrived) && (
            <CopyAlerts copy={team.copy} failure={failure} onCheck={onChange} />
          )}
        </fieldset>
        <div className="line mt-5">
          {team.copying ? (
            <>
              <button disabled={busy} onClick={onDone}>
                Continue without them
              </button>
              <button
                className="primary"
                disabled={busy || !teamReady}
                onClick={submit}
              >
                {busy ? "Copying…" : "Try again"}
              </button>
            </>
          ) : (
            <button className="primary ml-auto" onClick={onDone}>
              Done
            </button>
          )}
        </div>
      </>
    );
  return (
    <>
      <fieldset key="form" disabled={busy}>
        <Choice
          name="Repository"
          change={onLeave}
          text={
            <>
              <b ref={arrive} tabIndex={-1}>
                {repository}
              </b>
              <small>{folder.id}</small>
              {folder.moved && (
                <small className="waiting">
                  {moves[folder.moved]} Ducky uses the main checkout.
                </small>
              )}
              {added && (
                <small>
                  This folder is already in Ducky. Choose what to add.
                </small>
              )}
            </>
          }
        />
        <Choice
          name="Agent tool"
          open={open.tools}
          change={() => toggle("tools")}
          text={
            <>
              <b>{names([...known, ...adding]) || "None"}</b>
              {known.length > 0 && !open.tools && (
                <small>
                  {adding.length > 0 && names(known) + ": "}
                  Already has this project.
                </small>
              )}
              {adding.length > 0 && (
                <small>Ducky adds the folder to {names(adding)}.</small>
              )}
            </>
          }
        >
          {tools.map((t) => (
            <label key={t.id}>
              <input
                type="checkbox"
                checked={t.known || wanted.includes(t.id)}
                // A choice that cannot be made any more can still be undone.
                disabled={t.known || (!!t.problem && !wanted.includes(t.id))}
                onChange={(e) => {
                  setDecided(true);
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
        </Choice>
        <Choice
          name="Tasks"
          open={open.tasks}
          change={() => toggle("tasks")}
          changeRef={tasksChange}
          text={
            <>
              {links.length > 0 && (
                <ul className="links">
                  {links.map((l) => (
                    <li key={l.workspaceId + l.name}>
                      <b>{l.name}</b>
                      <small className={l.gone ? "waiting" : ""}>
                        {sourceName(l.tasks)} ·{" "}
                        {l.gone
                          ? "Its place is gone. You can link it again."
                          : added
                            ? "Linked in " + l.workspaceName
                            : "Comes back when you add the project"}
                      </small>
                    </li>
                  ))}
                </ul>
              )}
              {!tasks ? (
                <b className={tracker === "asana" ? "waiting" : ""}>
                  {tracker === "asana"
                    ? "Choose an Asana project or parent task"
                    : noTasks}
                </b>
              ) : (
                <>
                  <b>{chosen?.name ?? "GitHub Issues"}</b>
                  <small>
                    {chosen
                      ? sourceName(tasks) + (links.length ? " · New" : "")
                      : "Everyone who can see the repository can read them."}
                  </small>
                </>
              )}
            </>
          }
        >
          <div className="flex flex-wrap gap-3">
            {(
              [
                ["github", "GitHub Issues"],
                ["asana", "Asana"],
                ["none", noTasks],
              ] as const
            ).map(([id, label]) => (
              <label key={id}>
                <input
                  type="radio"
                  name="tracker"
                  checked={tracker === id}
                  onChange={() => choose(id)}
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
                        setOpened({ ...opened, tasks: false });
                        // This row goes away.
                        tasksChange.current?.focus();
                        onChange();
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
        </Choice>
        {tasks && !alive && (
          <Choice
            name="Workspace"
            open={open.workspace}
            change={() => toggle("workspace")}
            text={
              place === "main" ? (
                <>
                  <b>Main checkout</b>
                  {opens && (
                    <small>Ducky opens it as a workspace in Paseo.</small>
                  )}
                </>
              ) : place === "new" ? (
                <>
                  <b>New worktree</b>
                  <small>
                    {!mainFree && "The main checkout has other tasks. "}
                    Ducky creates it from origin/HEAD with{" "}
                    {orchestratorNames[builder]}, which may run the setup
                    commands of the repository.
                  </small>
                </>
              ) : (
                <b className={workspace ? "" : "waiting"}>
                  {others.find((w) => w.id === workspace)?.name ??
                    "Choose a workspace"}
                </b>
              )
            }
          >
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
                aria-label="Existing workspace"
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
                    label="Agent tool of the worktree"
                    options={usable}
                    value={builder}
                    onChange={setPicked}
                  />
                )}
              </>
            )}
          </Choice>
        )}
        {teamLine}
        <small className="add-note">
          It starts no agent and changes no file of the project.
        </small>
        {conflict && (
          <p role="alert" className="waiting">
            {conflict}
          </p>
        )}
        {silent.map((t) => (
          <p key={t.id} role="alert" className="waiting">
            {t.problem} Wait for {orchestratorNames[t.id]}, or do not add the
            project there.
          </p>
        ))}
        {team.copying && <CopyAlerts copy={team.copy} onCheck={onChange} />}
        {failure && (
          <p role="alert" className="failed">
            {failure}
          </p>
        )}
      </fieldset>
      <div className="line mt-5">
        <button disabled={busy} onClick={close}>
          Cancel
        </button>
        <button className="primary" disabled={busy || !ready} onClick={submit}>
          {busy ? "Adding…" : failure ? "Try again" : "Add"}
        </button>
      </div>
    </>
  );
}

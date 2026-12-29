import { useId, useState } from "react";
import { Choice } from "./Choice.tsx";
import {
  OrchestratorSelect,
  firstOrchestrator,
} from "./OrchestratorSelect.tsx";
import {
  AgentsChoice,
  CodeChoice,
  CrashesChoice,
  crashesReady,
  TasksChoice,
  toolList,
  type Crashes,
} from "./ServiceChoices.tsx";
import { TeamLine, useTeamLine } from "./TeamLine.tsx";
import { useDucky } from "../lib/ducky.ts";
import { useAsk } from "../lib/team.ts";
import { type Adding } from "../panels/AddProject.tsx";
import { type FolderCheck } from "../../shared/schema/folders.ts";
import { workspaceTitle } from "../../shared/schema/projects.ts";
import { type FoundList, type TaskSource } from "../../shared/schema/tasks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { agentServices, tasksIn, toolOf } from "../../services/index.ts";
import {
  listServices,
  sameSource,
  shortName,
  sourceLink,
  suggestedTracker,
  type Tracker,
} from "../../shared/tasks.ts";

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
  // The project is in Ducky, and only does not follow My team yet.
  landed: boolean;
  onChange: () => void;
  onDone: () => void;
  // Returns to the list of folders.
  onLeave: () => void;
  onSubmit: (adding: Adding) => void;
}) {
  const { close, data } = useDucky();
  const asking = useAsk();
  const heading = useId();
  const { added, links, repository, workspaces } = folder;
  // The overview is newer than the check when a tool stops answering.
  const tools = folder.tools.map((t) => ({
    ...t,
    problem: data.errors[t.id] ?? t.problem,
  }));
  const known = tools.filter((t) => t.known).map((t) => t.id);
  // Those of the project. At first, the ones that have the folder, or a tool that can
  // get it.
  const [wanted, setWanted] = useState<OrchestratorId[]>(() => {
    const open = tools.filter((t) => !t.problem).map((t) => t.id);
    return known.length || !open.length ? known : [firstOrchestrator(open)];
  });
  // Ducky took a tool because none had the folder. When one has it after all, only
  // the owner can want another one.
  const [decided, setDecided] = useState(false);
  if (!decided && known.length && wanted.some((id) => !known.includes(id)))
    setWanted(known);
  const missing = tools.filter((t) => !t.known && wanted.includes(t.id));
  const adding = missing.map((t) => t.id);
  const kept = links.filter((l) => !l.gone);
  const [tracker, setTracker] = useState<Tracker | "none">(() => {
    // The links of a removed project come back. Without a tool, the project needs
    // one, not more tasks.
    if (added ? !known.length : kept.length) return "none";
    return suggestedTracker(
      repository,
      kept.map((l) => l.tasks),
    );
  });
  const [chosen, setChosen] = useState<FoundList>();
  const [name, setName] = useState(shortName(repository));
  const service = tracker === "none" ? undefined : tasksIn({ tracker });
  // The owner must still choose a list of the service.
  const unchosen = chosen ? undefined : service?.lists;
  const tasks: TaskSource | undefined =
    service && !unchosen
      ? { tracker, ...(chosen && { kind: chosen.kind, id: chosen.id }) }
      : undefined;
  // A folder without tasks has every tool that knows it.
  const own = tracker === "none" ? [...new Set([...known, ...wanted])] : wanted;
  const usable = tools
    .filter((t) => own.includes(t.id) && !t.problem)
    .map((t) => t.id);
  const linked = tasks && links.find((l) => sameSource(l.tasks, tasks));
  // Until the owner chooses, tasks that are linked again keep their app.
  const [reported, setReported] = useState<{ app: Crashes }>();
  const crashes = reported ? reported.app : linked?.app;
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
    crashes?: boolean;
    workspace?: boolean;
    bots?: boolean;
  }>(added && tracker !== "none" ? { tasks: true } : {});
  const open = {
    tools: !usable.length,
    tasks: !!unchosen,
    crashes: !crashesReady(crashes),
    workspace: !mainFree,
    bots: false,
    ...opened,
  };
  const team = useTeamLine({ folder, tools: usable });
  const toggle = (id: keyof typeof open) =>
    setOpened({ ...opened, [id]: !open[id] });

  const alive = !!linked && !linked.gone;
  const conflict = alive
    ? service?.taken.chosen
    : !tasks || place !== "new"
      ? undefined
      : workspaces.some((w) => w.name === name.trim())
        ? "Use the existing workspace or enter a new name."
        : name.trim() && !workspaceTitle.safeParse(name).success
          ? "Enter a workspace name of 120 characters at most that does not start with a hyphen."
          : undefined;
  const silent = missing.filter((t) => t.problem);
  const teamReady = !team.checking && !team.problem;
  const ready =
    teamReady &&
    !conflict &&
    !silent.length &&
    !!usable.length &&
    (!tasks || crashesReady(crashes)) &&
    (tasks
      ? place === "main" ||
        (place === "new"
          ? !!name.trim() && usable.includes(builder)
          : others.some((w) => w.id === workspace))
      : tracker === "none" && (!added || adding.length > 0 || team.following));
  function choose(next: typeof tracker) {
    setTracker(next);
    setChosen(undefined);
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
        orchestrators: tasks ? own : adding,
        ...(tasks && {
          ...{ tasks, app: crashes?.trim() },
          ...(place === "new"
            ? { workspaceName: name.trim(), orchestrator: builder }
            : { workspaceId: place === "main" ? folder.id : workspace }),
        }),
      },
      follow: team.follow,
    });
  };
  const sourceName = (tasks: TaskSource) =>
    sourceLink({ tasks, repository }).label;
  const noTasks = kept.length ? "No other tasks" : "No tasks for now";
  const opens =
    !workspaces.some((w) => w.id === folder.id) &&
    !usable.some((tool) => toolOf(tool).listsCheckout);
  const opener = agentServices().find((s) => !s.listsCheckout);
  // The two forms below have the same keys, so what the owner chose stays when the
  // project is added and the rest fails.
  const teamLine = (
    <TeamLine
      key="team"
      line={team}
      open={open.bots}
      toggle={() => toggle("bots")}
      onChange={onChange}
    />
  );
  const alerts = (
    <>
      {team.problem && (
        <p role="alert" className="waiting">
          {team.problem}
        </p>
      )}
      {failure && (
        <p role="alert" className="failed">
          {failure}
        </p>
      )}
    </>
  );
  if (landed)
    return (
      <>
        <p role="status">
          <b>{repository}</b> is in Ducky.
          {team.following && !busy && " It does not follow My team yet."}
        </p>
        <fieldset key="form" disabled={busy || asking.busy}>
          {teamLine}
          {team.following && alerts}
        </fieldset>
        <div className="line mt-5">
          {team.following ? (
            <>
              <button disabled={busy} onClick={onDone}>
                Continue without it
              </button>
              <button
                className="primary"
                disabled={busy || asking.busy || !team.follow || !teamReady}
                onClick={() =>
                  asking.ask({
                    title: "Follow My team?",
                    action: "Follow My team",
                    ...team.follow!,
                    done: onDone,
                  })
                }
              >
                Try again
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
        <section aria-labelledby={heading}>
          <h3 id={heading}>Services</h3>
          <AgentsChoice
            tools={tools}
            chosen={own}
            fixed={tracker === "none"}
            open={open.tools}
            toggle={() => toggle("tools")}
            onChange={(chosen) => {
              setDecided(true);
              setWanted(chosen);
              onChange();
            }}
            notes={
              <>
                {known.some((id) => own.includes(id)) && !open.tools && (
                  <small>
                    {adding.length > 0 &&
                      toolList(known.filter((id) => own.includes(id))) + ": "}
                    Already has this folder.
                  </small>
                )}
                {adding.length > 0 && (
                  <small>Ducky adds the folder to {toolList(adding)}.</small>
                )}
              </>
            }
          />
          <TasksChoice
            open={open.tasks}
            toggle={() => toggle("tasks")}
            tracker={tracker}
            onTracker={choose}
            onChosen={(source) => {
              setChosen(source);
              setName(source.name);
              setOpened({ ...opened, tasks: false });
              onChange();
            }}
            options={[
              ...listServices(repository).map(
                (s) => [s.tracker, s.label] as const,
              ),
              ["none", noTasks],
            ]}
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
                  <b className={unchosen ? "waiting" : ""}>
                    {unchosen ? "Choose " + unchosen.what : noTasks}
                  </b>
                ) : (
                  <>
                    <b>{chosen?.name ?? service?.label}</b>
                    <small>
                      {chosen
                        ? sourceName(tasks) + (links.length ? " · New" : "")
                        : service?.words.readers}
                    </small>
                  </>
                )}
              </>
            }
          />
          <CodeChoice repository={repository} />
          {tasks && (
            <CrashesChoice
              value={crashes}
              open={open.crashes}
              toggle={() => toggle("crashes")}
              onChange={(value) => {
                setReported({ app: value });
                // It stays open once the ID is complete.
                setOpened({ ...opened, crashes: true });
                onChange();
              }}
            />
          )}
        </section>
        {tasks && !alive && (
          <Choice
            name="Workspace"
            open={open.workspace}
            change={() => toggle("workspace")}
            text={
              place === "main" ? (
                <>
                  <b>Main checkout</b>
                  {opens && opener && (
                    <small>
                      Ducky opens it as a workspace in {opener.name}.
                    </small>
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
        {alerts}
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

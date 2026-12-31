import { useId, useState } from "react";
import { Choice } from "./Choice.tsx";
import {
  OrchestratorSelect,
  firstOrchestrator,
} from "./OrchestratorSelect.tsx";
import {
  AgentsChoice,
  chosenTasks,
  CodeChoice,
  listedWith,
  LostList,
  taskOptions,
  TasksChoice,
  toolList,
  toolsIn,
  withoutAgents,
  withoutTasks,
  type Listed,
  type Tools,
} from "./ServiceChoices.tsx";
import { ListCommandsForm, useListCommands } from "./ListCommands.tsx";
import { TeamLine, useTeamLine } from "./TeamLine.tsx";
import { nameOf, whereName } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { useAsk } from "../lib/team.ts";
import { type Adding } from "../panels/AddProject.tsx";
import { type FolderCheck } from "../../shared/schema/folders.ts";
import { computerOf, pathOf } from "../../shared/places.ts";
import { workspaceTitle } from "../../shared/schema/projects.ts";
import { type FoundList, type TaskSource } from "../../shared/schema/tasks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { agentServices, tasksIn, toolOf } from "../../services/index.ts";
import { folderRepository } from "../../services/none/index.ts";
import {
  hasList,
  sameSource,
  shortName,
  sourceLink,
  suggestedTracker,
  withoutList,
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
  // The project is in Ducky, and only does not follow its team yet.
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
  const [wanted, setWanted] = useState<Tools>(() => {
    const open = tools.filter((t) => !t.problem).map((t) => t.id);
    return known.length || !open.length ? known : [firstOrchestrator(open)];
  });
  // Ducky took a tool because none had the folder. When one has it after all, only
  // the owner can want another one.
  const [decided, setDecided] = useState(false);
  if (
    !decided &&
    known.length &&
    toolsIn(wanted).some((id) => !known.includes(id))
  )
    setWanted(known);
  const kept = links.filter((l) => !l.gone);
  const [alone, setAlone] = useState(() =>
    links.some((l) => l.code === "none"),
  );
  const code = !!repository && !alone;
  // The repository of the project, with or without a code service.
  const home = code ? repository : folderRepository(folder.id);
  const [{ lost, tracker }, setListed] = useState<Listed>(() => {
    // The links of a removed project come back. Without a tool, the project needs
    // one, not more tasks.
    if (added ? !known.length : kept.length) return { tracker: "none" };
    const taken = kept.map((l) => l.tasks);
    // Nothing says which list a folder without a code service could have.
    const { tracker } = withoutList(folder.id);
    return {
      tracker:
        code || taken.some((tasks) => !hasList({ tasks }))
          ? suggestedTracker(home, taken, data.projects ?? [])
          : tracker,
    };
  });
  // A removed project without an agent tool comes back as it was. Any other one only needs
  // its folder.
  const returning =
    !added && tracker === "none" && kept.every((l) => l.agents === "none")
      ? kept.at(0)
      : undefined;
  const [chosen, setChosen] = useState<FoundList>();
  const suggested = repository ? shortName(repository) : folder.name;
  const [name, setName] = useState(suggested);
  const service = tracker === "none" ? undefined : tasksIn({ tracker });
  const commands = useListCommands(tracker);
  const tasks =
    commands.source ??
    (tracker === "none" ? undefined : chosenTasks(tracker, chosen, folder.id));
  // What the owner must still do for a list of the service.
  const unchosen = tasks
    ? undefined
    : commands.words
      ? commands.step
      : service?.lists && "Choose " + service.lists.what;
  const idle = !!returning || (tracker !== "none" && wanted === "none");
  // A folder without tasks has every tool that knows it.
  const own = idle
    ? []
    : tracker === "none"
      ? [...new Set([...known, ...toolsIn(wanted)])]
      : toolsIn(wanted);
  const missing = tools.filter((t) => !t.known && own.includes(t.id));
  const adding = missing.map((t) => t.id);
  const usable = tools
    .filter((t) => own.includes(t.id) && !t.problem)
    .map((t) => t.id);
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
  const place = idle ? "main" : placed === "main" && !mainFree ? "new" : placed;
  const [workspace, setWorkspace] = useState("");
  // Until the owner chooses, the tool of the worktree follows the tools above.
  const [picked, setPicked] = useState<OrchestratorId>();
  const builder = picked ?? firstOrchestrator(usable);

  // What the owner opened or closed. The rest is open when it needs a choice.
  const [opened, setOpened] = useState<{
    tools?: boolean;
    tasks?: boolean;
    code?: boolean;
    workspace?: boolean;
    bots?: boolean;
  }>(added && tracker !== "none" ? { tasks: true } : {});
  const open = {
    tools: !idle && !usable.length,
    tasks: !!unchosen || (!!commands.words && commands.isTouched),
    code: false,
    workspace: !mainFree,
    bots: false,
    ...opened,
  };
  const team = useTeamLine({ folder, tools: usable, home, code, idle });
  const toggle = (id: keyof typeof open) =>
    setOpened({ ...opened, [id]: !open[id] });

  const alive = !!linked && !linked.gone;
  const conflict = alive
    ? service?.taken.chosen
    : tasks && idle && !mainFree
      ? "The main checkout has other tasks, and a project without an agent tool needs it. Choose an agent tool."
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
    (idle || !!usable.length) &&
    (tasks
      ? place === "main" ||
        (place === "new"
          ? !!name.trim() && usable.includes(builder)
          : others.some((w) => w.id === workspace))
      : tracker === "none" && (!added || adding.length > 0 || team.following));
  function choose(next: Listed) {
    setListed(next);
    setChosen(undefined);
    setName(suggested);
    onChange();
  }
  // What Ducky saves about a project beside its folder.
  const linkOf = (tasks: TaskSource) => ({
    ...{ tasks, code: code ? undefined : ("none" as const) },
    agents: idle ? ("none" as const) : undefined,
  });
  const submit = () => {
    setDecided(true);
    // The check that runs after a failure must not choose again.
    team.choose(team.picked?.id ?? null);
    onSubmit({
      request: {
        sourceId: folder.id,
        orchestrators: tasks ? own : adding,
        ...(returning && {
          ...linkOf(returning.tasks),
          workspaceId: returning.workspaceId,
        }),
        ...(tasks && {
          ...linkOf(tasks),
          ...(place === "new"
            ? { workspaceName: name.trim(), orchestrator: builder }
            : { workspaceId: place === "main" ? folder.id : workspace }),
        }),
      },
      before:
        tasks && commands.words
          ? async () => ({ tasks: await commands.save() })
          : undefined,
      follow: team.follow,
    });
  };
  const sourceName = (tasks: TaskSource) =>
    sourceLink({ tasks, repository: home }).label;
  const noTasks = kept.length ? "No other tasks" : "Choose later";
  const opens =
    !idle &&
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
          <b>{repository ?? folder.name}</b> is in Ducky.
          {team.following &&
            !busy &&
            ` It does not follow ${team.picked?.name} yet.`}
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
                    title: `Follow ${team.picked?.name}?`,
                    action: `Follow ${team.picked?.name}`,
                    request: team.follow!.request,
                    seen: team.follow!.seen,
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
          name={repository ? "Repository" : "Folder"}
          change={onLeave}
          text={
            <>
              <b ref={arrive} tabIndex={-1}>
                {repository ?? folder.name}
              </b>
              <small>
                {[nameOf(data, computerOf(folder.id)), pathOf(folder.id)]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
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
            chosen={idle ? "none" : own}
            fixed={tracker === "none"}
            open={!returning && open.tools}
            toggle={returning ? undefined : () => toggle("tools")}
            onChange={(chosen) => {
              setDecided(true);
              setWanted(chosen);
              // The box that has the focus stays there.
              setOpened({ ...opened, tools: true });
              onChange();
            }}
            notes={
              <>
                {idle && (
                  <small>
                    {withoutAgents({
                      list: hasList({
                        tasks: returning?.tasks ?? { tracker },
                      }),
                      code,
                    })}
                    {returning &&
                      " You can change this later in the services of the project."}
                  </small>
                )}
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
            onTracker={(tracker) => {
              choose({ tracker });
              // Only a project keeps a choice of code, and there is none yet.
              if (tracker === "none" && !links.length) setAlone(false);
              setOpened({ ...opened, tasks: true });
            }}
            onChosen={(source) => {
              setChosen(source);
              setName(source.name);
              setOpened({ ...opened, tasks: false });
              onChange();
            }}
            options={[...taskOptions(home), ["none", noTasks]]}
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
                  <>
                    <b className={unchosen ? "waiting" : ""}>
                      {unchosen ?? noTasks}
                    </b>
                    {!unchosen && !kept.length && (
                      <small>
                        Ducky adds only the folder. You choose its tasks later,
                        on its card.
                      </small>
                    )}
                  </>
                ) : (
                  <>
                    <b>
                      {chosen?.name ??
                        (commands.words ? commands.name : service?.label)}
                    </b>
                    <small>
                      {chosen
                        ? sourceName(tasks) + (links.length ? " · New" : "")
                        : hasList({ tasks })
                          ? (service?.words.readers ??
                            (commands.words && service?.label))
                          : withoutTasks(!idle)}
                    </small>
                    <LostList lost={lost} />
                  </>
                )}
              </>
            }
          >
            <ListCommandsForm own={commands} onChange={onChange} />
          </TasksChoice>
          <CodeChoice
            on={whereName(data, computerOf(folder.id))}
            repository={repository}
            chosen={code}
            open={open.code}
            toggle={service && !links.length ? () => toggle("code") : undefined}
            onChange={(next) => {
              setAlone(!next);
              const listed = listedWith({ lost, tracker }, next);
              if (listed.tracker !== tracker) choose(listed);
              onChange();
            }}
            notes={
              service &&
              repository &&
              links.length > 0 && (
                <small>
                  It is the same for every project of this folder. You can
                  change it in the services of one of them.
                </small>
              )
            }
          />
        </section>
        {tasks && !alive && (
          <Choice
            name="Workspace"
            open={!idle && open.workspace}
            change={idle ? undefined : () => toggle("workspace")}
            text={
              place === "main" ? (
                <>
                  <b>Main checkout</b>
                  {idle && (
                    <small>
                      A project without an agent tool uses no other place.
                    </small>
                  )}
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
                    Ducky creates it from{" "}
                    {code
                      ? "origin/HEAD"
                      : "the default branch of this folder"}{" "}
                    with {orchestratorNames[builder]}, which may run the setup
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

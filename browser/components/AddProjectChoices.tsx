import { useId, useState } from "react";
import { Choice } from "./Choice.tsx";
import {
  OrchestratorSelect,
  firstOrchestrator,
} from "./OrchestratorSelect.tsx";
import {
  addingFor,
  chosenTasks,
  firstTools,
  firstTracker,
  homeFor,
  isAlone,
  movedWords,
  nameFor,
  newWorkspace,
  silentTool,
  toolsIn,
  type Tools,
  type Workspace,
} from "../../shared/add-project.ts";
import {
  AgentsChoice,
  CodeChoice,
  listedWith,
  LostList,
  taskOptions,
  TasksChoice,
  toolList,
  withoutAgents,
  withoutTasks,
  type Listed,
} from "./ServiceChoices.tsx";
import { ListCommandsForm, useListCommands } from "./ListCommands.tsx";
import { TeamLine, useTeamLine } from "./TeamLine.tsx";
import { nameOf, whereName } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { useAsk } from "../lib/team.ts";
import { type Adding } from "../panels/AddProject.tsx";
import { type FolderCheck } from "../../shared/schema/folders.ts";
import { computerOf, pathOf } from "../../shared/places.ts";
import { type FoundList, type TaskSource } from "../../shared/schema/tasks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { agentServices, tasksIn, toolOf } from "../../services/index.ts";
import { hasList, sourceLink } from "../../shared/tasks.ts";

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
  const [wanted, setWanted] = useState<Tools>(() =>
    firstTools({ tools }, firstOrchestrator),
  );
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
  const [alone, setAlone] = useState(() => isAlone(folder));
  const code = !!repository && !alone;
  const home = homeFor(folder, code);
  const [{ lost, tracker }, setListed] = useState<Listed>(() => ({
    tracker: firstTracker(folder, code, data.projects ?? []),
  }));
  const [chosen, setChosen] = useState<FoundList>();
  const suggested = nameFor(folder);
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
  const [placed, setPlace] = useState<Workspace>("main");
  const [workspace, setWorkspace] = useState("");
  // Until the owner chooses, the tool of the worktree follows the tools above.
  const [picked, setPicked] = useState<OrchestratorId>();
  const choices = addingFor({
    ...{ code, name, placed, tasks, tracker, wanted, workspace },
    folder: { ...folder, tools },
    toolFor: (usable) => picked ?? firstOrchestrator(usable),
  });
  const { adding, alive, builder, conflict, idle, mainFree } = choices;
  const { others, own, place, returning, silent, usable } = choices;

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

  const teamReady = !team.checking && !team.problem;
  const ready = teamReady && choices.isReady(team.following);
  function choose(next: Listed) {
    setListed(next);
    setChosen(undefined);
    setName(suggested);
    onChange();
  }
  const submit = () => {
    setDecided(true);
    // The check that runs after a failure must not choose again.
    team.choose(team.picked?.id ?? null);
    onSubmit({
      request: choices.request,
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
                  {movedWords[folder.moved]} Ducky uses the main checkout.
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
                    {newWorkspace({
                      ...{ code, mainFree, tool: orchestratorNames[builder] },
                    })}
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
            {silentTool(t.problem, orchestratorNames[t.id])}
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

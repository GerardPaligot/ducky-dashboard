import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Rocket } from "lucide-react";
import { useEffect, useState } from "react";
import { AgentFields, useAgentChoice } from "../components/AgentFields.tsx";
import { BlockedBy, RelatedOption } from "../components/TaskState.tsx";
import { holding, isHeld } from "../lib/client.ts";
import { missingSide } from "../lib/configurations.ts";
import { demoMode, read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import {
  launch as sendLaunch,
  launchNotice,
  refreshAccounts,
  type Launched,
} from "../lib/launch.ts";
import { type Popup } from "../lib/popup.ts";
import { short } from "../lib/update.ts";
import { toolsOf } from "../lib/work.ts";
import { comparable, launchPrompt } from "../../shared/launch.ts";
import { comparisonStart } from "../../shared/schema/comparisons.ts";
import {
  instructionLimit,
  type Assignment,
  type LaunchRequest,
} from "../../shared/schema/launch.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";

type Shared = Pick<
  LaunchRequest,
  "profile" | "instructions" | "includeRelated" | "comparison"
>;

type Props = {
  project: DuckyProject;
  task: Task;
  // The agent that already runs, when only the other one is missing.
  started?: Assignment;
};

function NewComparison({ project, task, started }: Props) {
  const { close, data: overview, finish, report, shown, tasks } = useDucky();
  const data = { ...shown, tasks };
  // The latest known launches, which a failed refresh does not clear.
  const { assignments = [] } = overview;
  const tools = toolsOf(overview, project.sourceId);
  const [comparisonId] = useState(() => crypto.randomUUID());
  // Read once for each form, so that both agents start from the same commit.
  const start = useQuery({
    enabled: !started,
    queryKey: ["comparison-start", project.id, comparisonId],
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) =>
      read(`/api/projects/${project.id}/start`, comparisonStart, {
        signal,
        failure: "Ducky could not read the commit to start from.",
      }),
  });
  const comparison =
    started?.comparison ??
    (start.data && { id: comparisonId, commit: start.data.commit });
  const [profile, setProfile] = useState<ProfileId>(started?.profile ?? "auto");
  const [instructions, setInstructions] = useState(started?.instructions ?? "");
  const [includeRelated, setIncludeRelated] = useState(
    started ? started.includeRelated : false,
  );
  // The project's own list, because the server builds the prompt from it too.
  const current = data.tasks.find((t) => t.id === task.id);
  const shared: Shared = { profile, instructions, includeRelated, comparison };
  const common = {
    data,
    assignments,
    project,
    task,
    tools,
    shared,
  };
  const a = useSide({ ...common, side: "first" });
  const b = useSide({ ...common, side: "second" });
  // Decided once, or the form would change under the user.
  const [missingOne] = useState(
    () =>
      started &&
      missingSide(started, { first: a.choice.value, second: b.choice.value }),
  );
  const sides = missingOne
    ? [{ name: "Missing agent", ...(missingOne === "first" ? a : b) }]
    : [
        { name: "Agent A", ...a },
        { name: "Agent B", ...b },
      ];
  const open = sides.filter((side) => !side.held);
  const pending = sides.some((side) => side.launch.isPending);
  const locked = !!started || pending || open.length < sides.length;
  const finished = !pending && !open.length;
  useEffect(() => {
    if (!finished) return;
    const launched = sides.map((side) => side.held!);
    finish();
    report(
      launched.length > 1 &&
        launched.every((l) => l.status === "started" && !l.accountChanged)
        ? launchNotice(launched[0], "Two agents launched")
        : launched.map((l) => launchNotice(l)).join(" "),
    );
  }, [finished]);
  const required = profile === "custom";
  const blocked =
    !current ||
    !comparison ||
    (required && !instructions.trim()) ||
    open.some((side) => side.choice.blocked);
  function submit() {
    if (isHeld("launch")) return;
    for (const side of open) side.start();
  }
  const missing = !!started || open.length < sides.length;
  return (
    <>
      <Dialog.Title>
        {started ? "Start the missing agent" : "Start two agents"}
      </Dialog.Title>
      <strong>{task.title}</strong>
      <small>
        {project.name} · {project.repository} ·{" "}
        {demoMode ? "Simulation" : "Each agent gets its own new worktree"}
      </small>
      <p>
        {comparison ? (
          <>
            {started
              ? "It starts from the same commit as the other agent, "
              : "Both start from commit "}
            <code>{short(comparison.commit)}</code>.
          </>
        ) : start.isError ? (
          <span role="alert" className="failed">
            {start.error.message}{" "}
            <button
              className="inline-action"
              disabled={start.isFetching}
              onClick={() => start.refetch()}
            >
              Retry
            </button>
          </span>
        ) : (
          <span role="status">Reading the latest commit…</span>
        )}{" "}
        {!started && "This uses about twice the tokens of one run."}
      </p>
      {start.data?.latest === false && (
        <p className="waiting">
          Ducky could not fetch the repository, so a newer commit may exist.
        </p>
      )}
      <BlockedBy task={current ?? task} />
      <fieldset disabled={locked}>
        <div className="grid grid-cols-2 gap-3">
          <label>
            Profile
            <select
              value={profile}
              onChange={(e) => {
                const { id } = comparable.find((p) => p.id === e.target.value)!;
                setProfile(id);
                for (const side of sides) side.choice.load(id);
              }}
            >
              {comparable.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <RelatedOption
          task={task}
          tasks={data.tasks}
          checked={!!includeRelated}
          onChange={setIncludeRelated}
        />
        <label>
          Instructions for {started ? "this agent" : "both"}{" "}
          {required ? "(required)" : "(optional)"}
          <textarea
            placeholder="Add constraints, file paths or context links…"
            value={instructions}
            maxLength={instructionLimit.project}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </label>
        {missing && (
          <small>
            Both agents get the same profile and instructions, so these cannot
            change now.
          </small>
        )}
      </fieldset>
      <div className={sides.length > 1 ? "sides" : undefined}>
        {sides.map((side) => (
          <fieldset
            key={side.name}
            className="side"
            disabled={!!side.held || side.launch.isPending}
          >
            <legend>{side.name}</legend>
            <AgentFields choice={side.choice} />
            {side.choice.accounts.account && (
              <small className="wrap-anywhere">
                Account · {side.choice.accounts.account.name}
              </small>
            )}
            <details>
              <summary>
                Prompt preview <code>{side.prompt.length} characters</code>
              </summary>
              <pre>
                {side.prompt || "Ducky needs the commit and the task first."}
              </pre>
            </details>
            {side.launch.isPending ? (
              <p role="status">Creating worktree and starting agent…</p>
            ) : side.held ? (
              <p
                role="status"
                className={side.held.status === "started" ? "done" : "waiting"}
              >
                {side.held.status === "started"
                  ? "Started."
                  : `Unconfirmed. Check ${orchestratorNames[side.held.orchestrator]}.`}
              </p>
            ) : (
              side.launch.isError && (
                <p role="alert" className="failed">
                  {side.launch.error.message} Check{" "}
                  {orchestratorNames[side.launch.variables.orchestrator]} before
                  retrying.
                </p>
              )
            )}
          </fieldset>
        ))}
      </div>
      {!current && (
        <p role="alert">
          Ducky cannot read this task now. Wait for the next refresh.
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button className="secondary" disabled={pending} onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={blocked || pending || finished}
          onClick={submit}
        >
          <Rocket />
          {missing ? "Start the missing agent" : "Start both agents"}
        </button>
      </div>
    </>
  );
}

// One agent of the form. Its launch ID never changes, so a retry cannot start
// a second one.
function useSide({
  data,
  assignments,
  project,
  task,
  tools,
  shared,
  side,
}: {
  data: Snapshot;
  assignments: Assignment[];
  project: DuckyProject;
  task: Task;
  tools: OrchestratorId[];
  shared: Shared;
  side: "first" | "second";
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const { refresh } = useDucky();
  const choice = useAgentChoice({
    tools,
    profile: shared.profile,
    sourceId: project.sourceId,
    place: { project: project.sourceId },
    side,
  });
  const launch = useMutation({
    mutationKey: holding("launch"),
    retry: false,
    mutationFn: sendLaunch,
    onSettled(_, error) {
      if (error) void refreshAccounts();
      // Pending until the launches are read again. An older list can still hold
      // a launch that the server has just refused.
      return refresh();
    },
  });
  const request: LaunchRequest = {
    requestId,
    projectId: project.id,
    taskId: task.id,
    ...choice.value,
    ...shared,
  };
  const prompt =
    shared.comparison && data.tasks.some((t) => t.id === task.id)
      ? launchPrompt(request, { ...data, projects: [project] })
      : "";
  // An answer can be lost, so a saved launch wins over an error.
  const record = assignments.find((a) => a.requestId === requestId);
  const held: Launched | undefined = record
    ? { accountChanged: false, ...launch.data, ...recordState(record) }
    : launch.data;
  return {
    choice,
    launch,
    prompt,
    held,
    start: () => launch.mutate({ ...request, prompt }),
  };
}

const recordState = ({ status, orchestrator }: Assignment) => ({
  status,
  orchestrator,
});

export const pair: Popup<Props> = {
  className: ({ started }) =>
    "project-form launch-form" + (started ? "" : " wide"),
  Content: NewComparison,
};

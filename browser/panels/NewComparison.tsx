import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Rocket } from "lucide-react";
import { useEffect, useState } from "react";
import { type Launch } from "../components/AgentActions.tsx";
import { AgentFields, useAgentChoice } from "../components/AgentFields.tsx";
import { BlockedBy, RelatedOption } from "../components/TaskState.tsx";
import { demoStart } from "../lib/demo.ts";
import { short } from "../lib/update.ts";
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

// What Ducky answered to a launch that it did not refuse.
export type Launched = {
  status: Assignment["status"];
  orchestrator: OrchestratorId;
  accountChanged: boolean;
};

type Shared = Pick<
  LaunchRequest,
  "profile" | "instructions" | "includeRelated" | "comparison"
>;

export function NewComparison({
  data,
  assignments = [],
  project,
  task,
  started,
  tools,
  demo,
  send,
  settled,
  cancel,
  done,
}: {
  data: Snapshot;
  // The latest known launches, which a failed refresh does not clear.
  assignments?: Assignment[];
  project: DuckyProject;
  task: Task;
  // The agent that already runs, when only the other one is missing.
  started?: Assignment;
  tools: OrchestratorId[];
  demo: boolean;
  send: (value: Launch, project: DuckyProject) => Promise<Launched>;
  settled: (error: Error | null) => Promise<void>;
  cancel: () => void;
  done: (launched: Launched[]) => void;
}) {
  const [comparisonId] = useState(() => crypto.randomUUID());
  // Read once for each form, so that both agents start from the same commit.
  const start = useQuery({
    enabled: !started,
    queryKey: ["comparison-start", project.id, comparisonId],
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      if (demo) return demoStart;
      const response = await fetch(`/api/projects/${project.id}/start`, {
        signal,
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(
          typeof body.error === "string"
            ? body.error
            : "Ducky could not read the commit to start from.",
        );
      return comparisonStart.parse(body);
    },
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
    demo,
    send,
    settled,
    shared,
  };
  const a = useSide({ ...common, side: "first" });
  const b = useSide({ ...common, side: "second" });
  // The missing agent starts with the defaults of the side that differs.
  const sides = !started
    ? [
        { name: "Agent A", ...a },
        { name: "Agent B", ...b },
      ]
    : [{ name: "Missing agent", ...(started.provider === "claude" ? a : b) }];
  const open = sides.filter((side) => !side.held);
  const pending = sides.some((side) => side.launch.isPending);
  const locked = !!started || pending || open.length < sides.length;
  const finished = !pending && !open.length;
  useEffect(() => {
    if (finished) done(sides.map((side) => side.held!));
  }, [finished]);
  const required = profile === "custom";
  const blocked =
    !current ||
    !comparison ||
    (required && !instructions.trim()) ||
    open.some((side) => side.choice.blocked);
  const client = useQueryClient();
  function submit() {
    if (client.isMutating({ mutationKey: ["launch"] })) return;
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
        {demo ? "Simulation" : "Each agent gets its own new worktree"}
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
            <AgentFields choice={side.choice} csrf={data.csrf} />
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
        <button className="secondary" disabled={pending} onClick={cancel}>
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
  demo,
  send,
  settled,
  shared,
  side,
}: {
  data: Snapshot;
  assignments: Assignment[];
  project: DuckyProject;
  task: Task;
  tools: OrchestratorId[];
  demo: boolean;
  send: (value: Launch, project: DuckyProject) => Promise<Launched>;
  settled: (error: Error | null) => Promise<void>;
  shared: Shared;
  side: "first" | "second";
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const choice = useAgentChoice({
    demo,
    tools,
    profile: shared.profile,
    place: { project: project.sourceId },
    side,
  });
  const launch = useMutation({
    mutationKey: ["launch"],
    retry: false,
    mutationFn: (value: Launch) => send(value, project),
    // Pending until the launches are read again. An older list can still hold
    // a launch that the server has just refused.
    onSettled: (_, error) => settled(error),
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

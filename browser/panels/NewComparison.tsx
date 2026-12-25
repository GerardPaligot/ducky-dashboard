import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Rocket } from "lucide-react";
import { useEffect, useState } from "react";
import {
  BotSelect,
  BotSetup,
  MissingBot,
  useBotChoice,
} from "../components/BotChoice.tsx";
import { BotForm } from "../components/BotForm.tsx";
import { BlockedBy, RelatedOption } from "../components/TaskState.tsx";
import { TooLong } from "../components/TooLong.tsx";
import { holding, isHeld } from "../lib/client.ts";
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
import { botsOf } from "../../shared/bots.ts";
import { comparable, launchPrompt } from "../../shared/launch.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { comparisonStart } from "../../shared/schema/comparisons.ts";
import {
  instructionLimit,
  promptLimit,
  type Assignment,
  type LaunchRequest,
} from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";

type Shared = Pick<
  LaunchRequest,
  "instructions" | "includeRelated" | "comparison"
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
  // The bots that write code from the task alone.
  const writers = botsOf(overview.bots, project.sourceId).filter((b) =>
    started
      ? b.job === started.profile && b.id !== started.botId
      : comparable.some((p) => p.id === b.job),
  );
  const partners = (bot: Pick<Bot, "id" | "job">) =>
    writers.filter((b) => b.job === bot.job && b.id !== bot.id);
  const [[firstBot, secondBot]] = useState(() => {
    const first = started
      ? writers[0]
      : (writers.find((b) => partners(b).length) ?? writers[0]);
    return [first, started || !first ? undefined : partners(first)[0]];
  });
  // The side that gets the new bot.
  const [creating, setCreating] = useState<"first" | "second">();
  const [instructions, setInstructions] = useState(started?.instructions ?? "");
  const [includeRelated, setIncludeRelated] = useState(
    started ? started.includeRelated : false,
  );
  // The project's own list, because the server builds the prompt from it too.
  const current = data.tasks.find((t) => t.id === task.id);
  const shared: Shared = { instructions, includeRelated, comparison };
  const common = {
    data,
    assignments,
    project,
    task,
    tools,
    shared,
  };
  const a = useSide({ ...common, bot: firstBot });
  const b = useSide({ ...common, bot: secondBot });
  const pickedA = a.choice.picked;
  const pickedB = b.choice.picked;
  const sides = started
    ? [{ name: "Missing agent", offered: writers, ...a }]
    : [
        {
          name: "Agent A",
          // An agent that runs has settled the job.
          offered: writers.filter(
            (w) => w.id !== pickedB?.id && (!b.held || w.job === pickedB?.job),
          ),
          ...a,
        },
        {
          name: "Agent B",
          offered: pickedA
            ? writers.filter(
                (w) => w.job === pickedA.job && w.id !== pickedA.id,
              )
            : [],
          ...b,
        },
      ];
  // Both agents do the same job, so another one for A also changes B.
  const mismatched = !started && !!pickedB && pickedB.job !== pickedA?.job;
  useEffect(() => {
    if (mismatched && !b.held && !b.launch.isPending)
      b.choice.pick(
        pickedA &&
          writers.find((w) => w.job === pickedA.job && w.id !== pickedA.id),
      );
  }, [mismatched]);
  const differ =
    !!pickedA &&
    !!pickedB &&
    pickedA.instructions.trim() !== pickedB.instructions.trim();
  // The side that no bot of the project can take.
  const free = ({ choice }: typeof a) =>
    !choice.picked || choice.stale === "gone";
  const lacking =
    free(a) && !sides[0].offered.length
      ? "first"
      : !started && !free(a) && free(b) && !sides[1].offered.length
        ? "second"
        : undefined;
  const settled = started?.profile ?? (b.held ? pickedB : pickedA)?.job;
  const job = settled ?? "auto";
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
  const required =
    job === "custom" &&
    sides.some((side) => !side.choice.picked?.instructions.trim());
  const blocked =
    !current ||
    !comparison ||
    (required && !instructions.trim()) ||
    mismatched ||
    open.some(
      (side) => side.choice.blocked || side.prompt.length > promptLimit.project,
    );
  function submit() {
    if (isHeld("launch")) return;
    for (const side of open) side.start();
  }
  const missing = !!started || open.length < sides.length;
  const content = (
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
            Both agents get the same job and instructions from you, so these
            cannot change now.
          </small>
        )}
      </fieldset>
      {lacking && !pending && (
        <MissingBot
          job={job}
          second={!!started || lacking === "second" || !!b.held}
          create={() => setCreating(lacking)}
        />
      )}
      {differ && (
        <p className="waiting">
          The instructions of these two bots differ, so their results do not
          only compare the models.
        </p>
      )}
      <div className={sides.length > 1 ? "sides" : undefined}>
        {sides.map((side) => (
          <fieldset
            key={side.name}
            className="side"
            disabled={!!side.held || side.launch.isPending}
          >
            <legend>{side.name}</legend>
            <BotSelect choice={side.choice} offered={side.offered} />
            <BotSetup choice={side.choice} />
            <TooLong length={side.prompt.length} limit={promptLimit.project} />
            <details>
              <summary>
                Prompt preview <code>{side.prompt.length} characters</code>
              </summary>
              <pre>
                {side.prompt ||
                  "Ducky needs the bot, the commit and the task first."}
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

  // It stays on the page meanwhile, so it keeps what the owner wrote.
  return (
    <>
      {creating && (
        <>
          <h2>New bot</h2>
          <BotForm
            project={project}
            job={job}
            jobs={settled ? [job] : comparable.map((p) => p.id)}
            saved={(bot) => {
              setCreating(undefined);
              (creating === "first" ? a : b).choice.pick(bot);
            }}
            cancel={() => setCreating(undefined)}
          />
        </>
      )}
      <div hidden={!!creating}>{content}</div>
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
  bot,
}: {
  data: Snapshot;
  assignments: Assignment[];
  project: DuckyProject;
  task: Task;
  tools: OrchestratorId[];
  shared: Shared;
  // The bot that the form opens with.
  bot?: Bot;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const { refresh } = useDucky();
  const choice = useBotChoice({
    tools,
    sourceId: project.sourceId,
    place: { project: project.sourceId },
    initial: bot,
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
  const { picked } = choice;
  const request: LaunchRequest | undefined = picked && {
    requestId,
    projectId: project.id,
    taskId: task.id,
    ...choice.choice.value,
    profile: picked.job,
    bot: choice.bot,
    ...shared,
  };
  const prompt =
    request && shared.comparison && data.tasks.some((t) => t.id === task.id)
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
    start: () => request && launch.mutate({ ...request, prompt }),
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

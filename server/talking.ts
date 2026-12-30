// The conversation of a task in its workflow: when it starts, when it can get a message of
// Ducky, and when the turn of such a message ended.
import { randomUUID } from "node:crypto";
import { botsOf } from "../shared/bots.ts";
import { fillLead } from "../shared/chat.ts";
import { launchPrompt } from "../shared/launch.ts";
import {
  type ApprovedLaunch,
  type Assignment,
  type LaunchRequest,
  type NextSteps,
} from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type StepId, type Run } from "../shared/schema/workflows.ts";
import { type Talk, type TalkStart } from "../shared/schema/talks.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { type Asks, talkJob, talkMessage } from "../shared/talks.ts";
import { chiefOf, noChief } from "../shared/blocked.ts";
import { workflowOf } from "../shared/workflows-bots.ts";
import { asStarted } from "../shared/workflows-steps.ts";
import { type Planning } from "./launch-planning.ts";
import { hashOf, newKey } from "./leads.ts";
import { hiddenIn } from "./linked.ts";
import { whereOfWork } from "./located.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { silent } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import {
  lastMessage,
  liveTalk,
  notChecked,
  wasMerged,
  type Talks,
} from "./talks.ts";
import { isAtWork, wait, withoutProject } from "./turns.ts";
import {
  type Holder,
  type Next,
  type Starting,
  type Turn,
} from "./workflows-types.ts";
import { alone } from "./worktrees.ts";

// Who gets a message there: the agent, and the launch that says its tool and its provider.
export type Listener = { agentId: string; launch: Assignment };

type Settings = Pick<
  LaunchRequest,
  "account" | "bot" | "model" | "orchestrator" | "provider" | "reasoning"
>;

const noWork = "This task is over, or it has no agent.";

// Why another conversation takes the place of the one that this launch opened.
const whyLost = ({ agentId, orchestrator }: Assignment) =>
  agentId
    ? `The earlier conversation is no longer in ${orchestratorNames[orchestrator]}.`
    : `${orchestratorNames[orchestrator]} did not confirm the start of the earlier conversation.`;

type Work = Pick<Talk, "work" | "projectId" | "taskId" | "title">;

// The work of a workflow, or a task that ends without a pull request.
export type Topic = Holder & Pick<Run, "taskId" | "title">;

export function createTalking(
  stores: Stores,
  talks: Talks,
  {
    address,
    directory,
    launchFor,
    services,
    start,
    turnOf,
  }: {
    address: () => string;
    directory: Directory;
    launchFor: (
      catalog: Catalog,
      request: ApprovedLaunch,
      how: Omit<Planning, "planned" | "approvedBot">,
      byOwner?: true,
    ) => ReturnType<Starting["begin"]>;
    services: Pick<Services, "readOutcomes" | "writtenTasks">;
    start: (
      run: Holder,
      starting: Starting,
      catalog: Catalog,
      checkedAt: number,
    ) => Promise<Next>;
    turnOf: (record: Assignment | undefined, catalog: Catalog) => Promise<Turn>;
  },
) {
  const { bots, completions, designs, projects, workflows } = stores;

  // The launch that opened the worktree of this work. The designer comes before the builder.
  const firstOf = (work: string) =>
    projects.assignment(work) ??
    projects.assignment(designs.ofWork(work)?.id ?? "");

  // The steps that the owner approved for this work, also before it has a workflow.
  const stepsOf = (work: string): NextSteps | undefined =>
    workflows.run(work)?.next ?? designs.ofWork(work)?.build.workflow;

  // What each message of the conversation says about the project.
  const projectOf = (work: string, project: DuckyProject) =>
    asStarted(stepsOf(work) ?? {}, project);

  // Each message has a new key of the conversation, and only its hash is kept.
  function giveKey(talkId: string) {
    const key = newKey();
    stores.talks.saveKey(talkId, hashOf(key));
    return key;
  }

  // The teammate of the final check that the owner approved, else the Chief of Staff of the
  // project.
  function settingsFor({ projectId, work }: Work): Settings | undefined {
    const check = stepsOf(work)?.final?.check;
    if (check) {
      const { account, bot, model, orchestrator, provider, reasoning } = check;
      return { account, bot, model, orchestrator, provider, reasoning };
    }
    const sourceId = projects.list().find((p) => p.id === projectId)?.sourceId;
    if (!sourceId) return;
    const { final } = workflowOf(workflows.list(), sourceId);
    const chief = chiefOf(botsOf(bots.list(), sourceId), sourceId, final);
    return (
      chief && {
        ...chief.settings,
        bot: { id: chief.id, instructions: chief.instructions },
      }
    );
  }

  // Adds the conversation before its agent starts, so that a crash leaves a trace. One that
  // never started keeps its ID while something holds it back.
  function add(work: Work, settings: Settings, after?: string, id?: string) {
    const known = stores.talks.last(work.work);
    const started = known && projects.assignment(known.id);
    if (known && !started && !known.failed && !id) return known;
    if (known && !started) stores.talks.remove(known.id);
    const talk: Talk = {
      ...{ ...work, id: id ?? randomUUID(), at: new Date().toISOString() },
      orchestrator: settings.orchestrator,
      after: after ?? (started ? undefined : known?.after),
      workflow: stepsOf(work.work) && true,
      actions: [],
    };
    stores.talks.add(talk);
    return talk;
  }

  // Starts its agent, in the worktree of the agent that writes the code if its tool can.
  function open(
    { id, projectId, taskId, title, work }: Talk,
    settings: Settings,
    catalog: Catalog,
    how: Pick<Planning, "gate" | "workflow">,
    byOwner?: true,
  ) {
    const request: LaunchRequest = {
      ...{ ...settings, requestId: id, projectId, taskId, profile: talkJob },
      ...whereOfWork(stores, work),
      ...{ includeRelated: false, instructions: "" },
    };
    const project = projects.list().find((p) => p.id === projectId)!;
    const prompt = launchPrompt(request, {
      ...{ agents: [], errors: {}, prs: [] },
      tasks: services.writtenTasks(taskId),
      projects: [projectOf(work, project)],
    });
    return launchFor(
      catalog,
      { ...request, prompt },
      {
        ...how,
        asApproved: true,
        talk: { title, place: firstOf(work)?.workspaceId },
        fill: (prompt) => fillLead(prompt, address(), giveKey(id)),
      },
      byOwner,
    );
  }

  const workOf = ({ id, projectId, taskId, title }: Topic): Work => ({
    ...{ work: id, projectId, taskId, title },
  });

  async function begin(
    run: Topic,
    step: StepId,
    off: Starting["off"],
    catalog: Catalog,
    checkedAt: number,
    after?: string,
    live?: Starting["live"],
  ): Promise<Next> {
    const settings = settingsFor(workOf(run));
    if (!settings) return { kind: "stopped", step, reason: noChief };
    const talk = add(workOf(run), settings, after);
    const next = await start(
      run,
      {
        ...{ step, off, live, requestId: talk.id, launcher: settings },
        orchestrator: settings.orchestrator,
        hold: (note) => wait(step, note),
        wasStarted: () => !!projects.assignment(talk.id),
        begin: (gate) =>
          open(talk, settings, catalog, { gate, workflow: run.id }),
      },
      catalog,
      checkedAt,
    );
    if (next.kind === "stopped") stores.talks.fail(talk.id, next.reason);
    return next;
  }

  // Whether the agent never read this message. Its tool then refuses another one too.
  const isUnread = (
    { existingAgentId, previousUpdate }: Assignment,
    turn: Turn,
    catalog: Catalog,
  ) =>
    turn.kind === "lost" &&
    !turn.hidden &&
    (!!turn.gone ||
      catalog.agents.some(
        (a) => a.id === existingAgentId && a.updatedAt === previousUpdate,
      ));

  function isAnswered(work: string, { requestId }: Assignment) {
    const run = workflows.run(work);
    const design = designs.ofWork(work);
    return (
      !!run?.checks?.some((c) => c.requestId === requestId && c.answer) ||
      !!run?.choices?.some((c) => c.id === requestId && c.answer) ||
      [run, design].some((of) =>
        of?.blocks?.some((b) => b.id === requestId && b.answer),
      ) ||
      !!design?.checks?.some((c) => c.id === requestId && c.answer) ||
      !!completions
        .get(work)
        ?.events.some((e) => e.kind === "judged" && e.requestId === requestId)
    );
  }

  // What a conversation can do now. With `lost`, another one takes its place.
  async function look(
    talk: Talk,
    step: StepId,
    run: Topic,
    catalog: Catalog,
  ): Promise<Listener | { next: Next } | { lost?: string }> {
    const launch = projects.assignment(talk.id);
    if (!launch) return {};
    const tool = orchestratorNames[launch.orchestrator];
    const hold = (note: string, you?: true) => ({
      next: wait(step, note, you),
    });
    if (silent(catalog, launch.orchestrator))
      return hold(`Ducky cannot check ${tool}.`);
    const agent = catalog.agents.find((a) => a.id === launch.agentId);
    if (!agent) {
      const hidden = hiddenIn(projects, catalog, launch);
      if (hidden)
        return { next: withoutProject(run, step, hidden.kind, hidden.reason) };
      return isAtWork(await turnOf(launch, catalog))
        ? hold("The conversation with the Chief of Staff starts.")
        : { lost: whyLost(launch) };
    }
    if (agent.status === "waiting")
      return hold(
        `The Chief of Staff waits for a permission. Answer it in ${tool}.`,
        true,
      );
    const last = lastMessage(stores, talk)!;
    const isFirst = last.requestId === talk.id;
    if (!last.ended) {
      const turn = await turnOf(last, catalog);
      if (isAtWork(turn))
        return hold(
          isFirst
            ? "The Chief of Staff reads the task first."
            : "The Chief of Staff did not end its last turn yet.",
        );
      if (isUnread(last, turn, catalog))
        return { lost: "The earlier conversation did not get a message." };
    }
    if (agent.status === "running")
      return hold(
        "You talk with the Chief of Staff now. Ducky waits for the end of its turn.",
      );
    // Only a check or a look that failed there. After any other turn that failed, the next
    // message can work, and another conversation would lose what was said.
    if (agent.status === "failed" && !isFirst && !isAnswered(run.id, last))
      return { lost: "The earlier conversation failed." };
    return { agentId: agent.id, launch };
  }

  // The conversations whose last message Ducky did not see end.
  function unsettled() {
    const live = talks.live();
    if (!live.length) return [];
    const launches = projects.allAssignments();
    return live.flatMap((talk) => {
      const last = lastMessage(stores, talk, launches);
      return last && !last.ended ? [{ talk, last }] : [];
    });
  }

  return {
    isUnread,
    asStarted: projectOf,
    hasUnsettled: () => unsettled().length > 0,
    // Who gets the next message of Ducky. Else what the workflow waits for: its
    // conversation starts first, or somebody talks there.
    async ready(
      run: Topic,
      step: StepId,
      off: Starting["off"],
      catalog: Catalog,
      checkedAt: number,
      live?: Starting["live"],
    ): Promise<Listener | { next: Next }> {
      const talk = liveTalk(stores, run.id);
      const found = talk ? await look(talk, step, run, catalog) : {};
      if ("agentId" in found || "next" in found) return found;
      const { lost } = found;
      // The one before was lost too, and this one never got a message. The next one would end
      // the same way, so the owner decides. After that, Ducky tries again.
      if (
        lost &&
        talk?.after &&
        !talk.failed &&
        lastMessage(stores, talk)?.requestId === talk.id
      ) {
        stores.talks.fail(talk.id, lost);
        return { next: { kind: "stopped", step, reason: lost } };
      }
      const next = await begin(
        ...([run, step, off, catalog, checkedAt, lost, live] as const),
      );
      return {
        next:
          next.kind === "waiting" && !next.note
            ? {
                ...next,
                note: "The conversation with the Chief of Staff starts.",
              }
            : next,
      };
    },
    // The first one of a task, soon after the agent that writes its code. Nothing waits for
    // it, and one that failed starts again only when Ducky needs it.
    async first(
      run: Run,
      off: Starting["off"],
      catalog: Catalog,
      checkedAt: number,
    ) {
      if (!run.talks || !run.next.final || run.state.kind !== "waiting") return;
      const known = stores.talks.last(run.id);
      if (known && (known.failed || projects.assignment(known.id))) return;
      const code = projects.assignment(run.id);
      if (
        code?.status !== "started" ||
        !catalog.agents.some((a) => a.id === code.agentId)
      )
        return;
      await begin(run, run.state.step, off, catalog, checkedAt);
    },
    // The whole message for the agent, with what only it gets.
    message(work: string, id: string, asks: Asks, ask: string) {
      const talk = liveTalk(stores, work)!;
      return talkMessage(id, asks, ask, address(), giveKey(talk.id));
    },
    // Remembers which messages of Ducky ended, with their turn or with their answer. What the
    // agent does later is for the owner, who can write before that turn ends.
    async settle(catalog: Catalog) {
      for (const { talk, last } of unsettled()) {
        if (
          silent(catalog, last.orchestrator) ||
          hiddenIn(projects, catalog, last)
        )
          continue;
        const ended =
          isAnswered(talk.work, last) || !isAtWork(await turnOf(last, catalog));
        const now = projects.assignment(last.requestId);
        if (now && ended) projects.confirm({ ...now, ended });
      }
    },
    // The owner starts one from the task. The answer comes once its agent started.
    byOwner: ({ id, replaces, work }: TalkStart) =>
      alone("workflow " + work, async (): Promise<Answer> => {
        const launch = projects.assignment(id);
        if (launch) return { status: 200, body: { ok: true } };
        const code = firstOf(work);
        const run = workflows.run(work);
        if (!code || code.existingAgentId || run?.dismissed)
          return refuse(409, noWork);
        const project = projects.list().find((p) => p.id === code.projectId);
        try {
          if (project && (await wasMerged(stores, services, work, project)))
            return refuse(409, noWork);
        } catch {
          return refuse(502, notChecked);
        }
        const known = liveTalk(stores, work);
        const changed = refuse(
          409,
          "This conversation changed. Refresh the page, then try again.",
        );
        if (known?.id !== replaces) return changed;
        const catalog = await directory();
        const [now] = talks
          .shown(catalog, [{ id: code.projectId }])
          .filter((t) => t.id === known?.id);
        if (now && !["gone", "failed"].includes(now.state.kind)) return changed;
        const about: Work = {
          ...{ work, projectId: code.projectId, taskId: code.taskId },
          title: run?.title ?? code.taskId ?? "Task",
        };
        const settings = settingsFor(about);
        if (!settings) return refuse(409, noChief);
        // One whose agent was never asked for is not an earlier conversation.
        const earlier = now && projects.assignment(now.id);
        const after = earlier && whyLost(earlier);
        const talk = add(about, settings, after, id);
        const { status, body } = await open(talk, settings, catalog, {}, true);
        if (projects.assignment(id)) return { status: 200, body: { ok: true } };
        stores.talks.fail(
          id,
          "error" in body ? body.error : "The start was refused.",
        );
        return { status, body };
      }),
  };
}

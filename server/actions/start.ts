// `ducky start`: what the form of the page would send for the same choices, and what the owner
// reads before it.
import { needsPull } from "../../shared/state/start-words.ts";
import { createHash } from "node:crypto";
import { z } from "zod";
import { workId } from "../../services/none/index.ts";
import { codeName } from "../../services/index.ts";
import { evaluationOf } from "../../shared/completions.ts";
import {
  ideaJob,
  beginsWork,
  evaluatesIdea,
} from "../../shared/evaluations.ts";
import { canFixFeedback, lacksInstructions } from "../../shared/launch.ts";
import { firstLimits } from "../../shared/limits.ts";
import { linksTask } from "../../shared/links.ts";
import { computerOf } from "../../shared/places.ts";
import { quotaWarnings, usedAccounts } from "../../shared/quotas.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { botUse } from "../../shared/schema/kinds.ts";
import {
  conflictLimit,
  instructionLimit,
  instructions,
  type ApprovedLaunch,
  type Assignment,
} from "../../shared/schema/launch.ts";
import { type Condition } from "../../shared/schema/plans.ts";
import {
  profileOf,
  profiles,
  type ProfileId,
} from "../../shared/schema/profiles.ts";
import { type Lesson } from "../../shared/schema/lessons.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  orchestratorId,
  orchestratorNames,
} from "../../shared/schema/tools.ts";
import { type WrittenRequest } from "../../shared/schema/written.ts";
import {
  designersOf,
  firstTeam,
  reviewersOf,
  type StartCall,
  teamOf,
} from "../../shared/start-build.ts";
import {
  askedStart,
  startDefaults,
  type StartFacts,
} from "../../shared/start-defaults.ts";
import { type Prompt } from "../../shared/start-prompts.ts";
import { readersInShort } from "../../shared/start-notes.ts";
import {
  formProblem,
  placesOf,
  toolsAt,
} from "../../shared/state/computers.ts";
import { reusableAgents } from "../../shared/state/work.ts";
import { hasList, taskName } from "../../shared/tasks.ts";
import { forkRefused, refusesFork } from "../../shared/testing.ts";
import { twoTools } from "../../shared/workflows-bots.ts";
import { toTask } from "../../shared/written.ts";
import { define, type Action, type Draft } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { type Planning } from "../launch-planning.ts";
import { Refusal } from "../refusal.ts";
import { errorIn, type Answer } from "../route.ts";
import { launchAsked } from "../routes/launch.ts";
import { writtenStart } from "../prompts.ts";
import { startFacts, type StartReads } from "../start-facts.ts";
import { type Confirmation } from "../storage/confirmations.ts";
import { computerLine, named, taskIdOf, taskRef, taskTitle } from "./common.ts";
import { computerAsked, setupOf } from "./start-setup.ts";
import { namesOf, teamLines, textLine, warningsOf } from "./start-shown.ts";
import { launchEnd } from "./work-of.ts";

const name = z.string().trim().min(1).max(200);

export const startInput = z.strictObject({
  task: taskRef.optional(),
  pull: z.number().int().positive().optional(),
  idea: instructions.trim().min(1).max(instructionLimit.project).optional(),
  bot: name.optional(),
  // An agent tool, or the provider that runs in it.
  tool: name.optional(),
  ...{ account: name.optional(), model: name.optional() },
  ...{ reasoning: name.optional(), computer: name.optional() },
  use: name.optional(),
  note: instructions.max(instructionLimit.project).optional(),
  // The bot that writes it, or "none".
  design: name.optional(),
  refine: z.literal(true).optional(),
  ...{ with: name.array().optional(), without: name.array().optional() },
  after: taskRef.optional(),
  merge: z.enum(["me", "ducky"]).optional(),
  related: z.literal(true).optional(),
});

type Input = z.infer<typeof startInput>;

const hashOf = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const wrong = (says: string) => new Refusal(400, says);

// What the owner wants the agent to do. `split` is not a work of a bot: two of them read the
// task first.
export function useOf(wanted?: string): ProfileId | undefined {
  if (!wanted || wanted === "split") return;
  const all = profiles.map(({ id, use }) => ({ id, name: use }));
  return named(all, wanted, "work").id;
}

// What it is about: the task, the pull request, or an idea that Ducky saves first.
async function subjectOf(
  reads: StartReads,
  overview: Snapshot,
  project: DuckyProject,
  asked: Input,
  id: (name: string) => string,
  use?: ProfileId,
): Promise<
  Pick<StartFacts, "pr" | "prs" | "task" | "view"> & {
    written?: WrittenRequest;
  }
> {
  const given = [asked.task, asked.pull, asked.idea].filter(
    (one) => one !== undefined,
  );
  if (given.length !== 1)
    throw wrong("Give one task, or one of --pull and --idea.");
  const view = await reads.project(project.id, overview);
  if (asked.pull) {
    const { prs, problem } = await reads.pulls(project.id);
    const pr = prs.find((p) => p.number === asked.pull);
    if (!pr)
      throw new Refusal(
        404,
        problem ?? `There is no open pull request #${asked.pull} here.`,
      );
    return { view: { ...view, prs }, prs, pr };
  }
  if (asked.idea) {
    const isIdea = evaluatesIdea(use ?? ideaJob);
    if (!isIdea && hasList(project))
      throw wrong(
        "This project has a task list, so only an evaluation starts from a text. Write a task for other work.",
      );
    const title = asked.idea
      .split("\n")[0]
      .replace(/[\p{Cc}\u2028\u2029]+/gu, " ")
      .trim();
    const written: WrittenRequest = {
      ...{ id: workId(id("work")), projectId: project.id, text: asked.idea },
      title: title.length > 200 ? title.slice(0, 199).trim() + "…" : title,
      ...(isIdea && { idea: true }),
    };
    const task = toTask({ ...written, sourceId: project.sourceId });
    // An earlier try can have saved it.
    const others = view.tasks.filter((t) => t.id !== task.id);
    return {
      view: { ...view, tasks: [...others, task] },
      ...{ prs: [], task, written },
    };
  }
  const { prs, task } = await reads.task(
    project.id,
    taskIdOf(view.tasks, asked.task!),
  );
  const isListed = view.tasks.some((t) => t.id === task.id);
  return {
    view: isListed ? view : { ...view, tasks: [...view.tasks, task] },
    ...{ prs, task },
  };
}

// The project with what the owner accepted, as the prompt names it.
async function withAccepted(
  reads: StartReads,
  overview: Snapshot,
  project: DuckyProject,
  { lesson }: AcceptedWork,
): ReturnType<typeof subjectOf> {
  const view = await reads.project(project.id, overview);
  return {
    view: { ...view, lessons: { weekly: [], list: [lesson] } },
    prs: [],
  };
}

// What the owner asked about who works on it, with IDs in place of names.
function askOf(
  overview: Snapshot,
  project: DuckyProject,
  asked: Input,
  use?: ProfileId,
) {
  const { sourceId } = project;
  const ofProject = (overview.bots ?? []).filter(
    (b) => b.sourceId === sourceId,
  );
  const reviewers = reviewersOf(project, overview);
  const ids = (names: string[] = []) =>
    names.map((one) => named(reviewers, one, "reviewer").id);
  const { designers } = designersOf(overview, sourceId);
  return {
    use,
    bot: asked.bot && named(ofProject, asked.bot, "bot").id,
    design: asked.design
      ? asked.design.toLowerCase() === "none"
        ? (false as const)
        : named(designers, asked.design, "bot that writes a design").id
      : undefined,
    refine: asked.refine || asked.use === "split" || undefined,
    later: !!asked.after,
    ...{ with: ids(asked.with), without: ids(asked.without) },
    byYou: asked.merge === "me",
  };
}

// The agent that wrote a pull request solves its conflicts, as the form chooses it.
async function authorOf(
  reads: StartReads,
  project: DuckyProject,
  { pr, view }: Pick<StartFacts, "pr" | "view">,
) {
  if (!pr) return;
  const offer = await reads.author(project.id, pr.number);
  return "id" in offer
    ? reusableAgents(view, project.id).find((a) => a.id === offer.id)
    : undefined;
}

// Checks the start as the click would, and starts nothing. Gives its account.
async function look(ducky: Context, call: StartCall) {
  const begin = async (value: ApprovedLaunch, how: Planning) =>
    ducky.designEngine.start(value, await ducky.directory(), how);
  const { request } = call;
  const beside =
    "always" in request || "byHand" in request
      ? { always: request.always, byHand: request.byHand }
      : {};
  async function ask(): Promise<Answer> {
    switch (call.kind) {
      case "launch":
        return launchAsked(ducky, call.request, { look: true });
      case "design": {
        if (call.request.type !== "start") throw Error("It starts no design");
        const { build, request: designer } = call.request;
        return begin({ ...build, designer }, { look: true, ...beside });
      }
      // A later start and a split also refuse what nobody can plan.
      case "split":
        return begin(call.request.launch, { check: true, ...beside });
      case "plan":
        return begin(call.request.request, { check: true, ...beside });
    }
  }
  const answer = await ask();
  if (answer.status !== 200)
    throw new Refusal(
      answer.status,
      errorIn(answer) ?? "Ducky would refuse this start.",
    );
  const { account = "" } = answer.body as { account?: string };
  return account;
}

// The bot of a start, or why the owner has to choose one. `how` says with what.
export function checkChosen(
  { bot, offered, reason }: ReturnType<typeof startDefaults>,
  how = "Give one with --bot",
) {
  if (reason)
    throw new Refusal(
      409,
      !bot && offered.length
        ? `${reason} ${how}: ${namesOf(offered)}.`
        : reason,
    );
}

export function checkLength(prompts: Prompt[], what: string) {
  const long = prompts.find((p) => p.excess > 0);
  if (long)
    throw wrong(
      `The prompt “${long.name}” is too long by ${long.excess} characters. Shorten ${what}.`,
    );
}

// The launch that the record of a start waits for. A design starts before its builder.
const launchOf = ({ ids, path }: Confirmation) =>
  path === "/api/designs" ? ids.design : ids.launch;

// What the owner accepted, which an agent writes in place of a task.
export type AcceptedWork = {
  lesson: Lesson;
  title: string;
  line: string;
  target: string;
  done: string;
};

// The draft of `ducky start`, and the one of the work that the owner accepted.
export async function draftStart(
  ducky: Context,
  project: DuckyProject,
  asked: Input,
  id: (name: string) => string,
  accepted?: AcceptedWork,
): Promise<Draft> {
  const reads = startFacts(ducky);
  const overview = await reads.overview();
  const off = formProblem(project, overview);
  if (off) throw new Refusal(409, off);
  const wanted = useOf(asked.use) ?? (asked.idea ? ideaJob : undefined);
  const { written, ...subject } = accepted
    ? await withAccepted(reads, overview, project, accepted)
    : await subjectOf(
        ...([reads, overview, project, asked, id, wanted] as const),
      );
  const facts: StartFacts = { project, overview, ...subject };
  const { pr, task, view } = facts;

  // Before everything else, because only the page can go on then.
  const texts: Awaited<ReturnType<Context["outside"]["textsOf"]>> = [];
  const about = task
    ? [task.id]
    : view.tasks.filter((t) => pr && linksTask(pr, t)).map((t) => t.id);
  if (!written)
    for (const one of about) texts.push(...(await ducky.outside.textsOf(one)));
  // The owner confirmed the other ones on the page.
  const given = texts.filter((one) => !one.isOutside);

  const ask = askOf(overview, project, asked, wanted);
  const author =
    wanted === "conflict-fixer" && !ask.bot
      ? await authorOf(reads, project, facts)
      : undefined;
  const defaults = author
    ? {
        ...{ bot: undefined, designer: undefined, undesigned: undefined },
        ...{ profile: wanted, refine: false, posts: false, team: firstTeam },
        ...{ offered: [], reason: undefined },
      }
    : startDefaults(facts, {
        ...ask,
        applies: !!accepted,
      });
  const { bot, designer, profile, refine, undesigned } = defaults;
  checkChosen(defaults, accepted && "Give one after the name");
  if (!profile) throw wrong("Choose what the agent does with --use.");
  const { pushes, requiresPR, use } = profileOf(profile);
  if (requiresPR && !pr) throw wrong(needsPull);
  if (pr && pushes && !canFixFeedback(pr))
    throw new Refusal(
      409,
      "This work needs a verified PR branch in this repository.",
    );
  if (pr && refusesFork(profile, pr)) throw new Refusal(409, forkRefused);

  const computer = author
    ? computerOf(author.id)
    : computerAsked(overview, project, asked.computer, pr);
  const choose = async (one: Bot, more: typeof asked | { tool?: string }) => {
    const chosen = await setupOf(reads, project, one, more, computer);
    const { orchestrator } = chosen.value;
    if (!toolsAt(overview, project, computer).includes(orchestrator))
      throw new Refusal(
        409,
        `${orchestratorNames[orchestrator]} is not available for this project there.`,
      );
    return chosen;
  };
  const worker = bot && (await choose(bot, asked));
  // Both work in the same worktree, so a tool that the owner named counts for both.
  const drawer =
    designer &&
    (await choose(designer, {
      tool: orchestratorId.options.find(
        (one) => one === worker?.value.orchestrator && !!asked.tool,
      ),
    }));
  const clash =
    worker &&
    drawer &&
    twoTools(
      { name: designer.name, orchestrator: drawer.value.orchestrator },
      { name: bot.name, orchestrator: worker.value.orchestrator },
    );
  if (clash) throw new Refusal(409, clash);

  const after = asked.after ? taskIdOf(view.tasks, asked.after) : undefined;
  const awaited: Condition | undefined = after
    ? { type: "task", id: after }
    : undefined;
  const offer =
    pr && worker && !awaited && !refine
      ? await reads.worktree(project.id, pr.number, {
          ...{ computer, orchestrator: worker.value.orchestrator },
        })
      : undefined;
  const worktreeId = offer && "id" in offer ? offer.id : undefined;
  const comments = defaults.posts
    ? await reads.commenter(project.id)
    : undefined;
  const note = asked.note?.trim() ?? "";
  if (
    !designer &&
    !note &&
    lacksInstructions({
      ...{ profile, instructions: "" },
      bot: bot && { id: bot.id, instructions: bot.instructions },
    })
  )
    throw wrong("Write what it must do, with --note.");

  const choices: Parameters<typeof askedStart>[0] = {
    agent: {
      ...{ profile, computer, comments, worktreeId },
      bot: bot && { id: bot.id, instructions: bot.instructions },
      setup: worker?.value ?? {
        ...{ orchestrator: author!.orchestrator, provider: author!.provider },
      },
      existingAgentId: author?.id,
      instructions: designer ? "" : note,
      includeRelated: !!asked.related,
      ...(accepted && {
        lessons: accepted.lesson.id,
        cleanup: accepted.lesson.cleanup && (true as const),
      }),
    },
    design: designer &&
      drawer && {
        bot: { ...designer, settings: drawer.value },
        direction: note,
      },
    ...{ undesigned, team: defaults.team, refine, awaited },
  };
  const ids: Parameters<typeof askedStart>[2] = {
    ...{ launch: id("launch"), design: id("design") },
    ...{ commit: id("commit"), open: id("open"), fix: id("fix") },
    conflicts: Array.from({ length: conflictLimit }, (_, i) =>
      id("conflict " + i),
    ),
    review: Object.fromEntries(
      reviewersOf(project, overview).map((one) => [
        one.id,
        id("review " + one.id),
      ]),
    ),
  };
  const unwritten = askedStart(choices, facts, ids);
  const { launch: request } = unwritten;
  // Who continues it says what else has to be read.
  const team = teamOf(project, request, {
    ...{ data: overview, designed: !!designer, choices: defaults.team },
  });
  const poster = team.posting ? await reads.commenter(project.id) : undefined;
  if (asked.merge === "ducky" && !(team.on && team.byDucky))
    throw new Refusal(
      409,
      "Ducky does not merge this work by itself. Change who merges on the page of the project first.",
    );
  const built = await writtenStart(
    reads,
    { ...unwritten, team: { ...unwritten.team!, comments: poster } },
    facts,
  );
  checkLength(built.prompts, accepted ? "the note" : "--note");

  // Ducky has the text of an idea only after the code, so it cannot check its start before.
  const [account, quotas] = await Promise.all([
    written ? undefined : look(ducky, built.call),
    reads.quotas(),
  ]);
  const used = usedAccounts(
    [drawer, worker].flatMap((one) =>
      one
        ? {
            accounts: { ...one.value, account: one.account },
            computer,
            value: one.value,
          }
        : [],
    ),
    author,
  );
  const mate = bot?.name ?? "The agent that wrote it";
  const on = task
    ? written
      ? `“${task.title}”`
      : taskTitle(task)
    : pr
      ? `#${pr.number} ${pr.title}`
      : accepted!.title;
  const waits = after && view.tasks.find((t) => t.id === after);
  const evaluated =
    beginsWork(request) &&
    !!overview.completions?.some(
      (c) =>
        c.taskId === task?.id && c.projectId === project.id && evaluationOf(c),
    );
  const places = placesOf(overview, project.sourceId);
  return {
    ...{ path: built.call.path, request: built.call.request },
    first: written && { path: "/api/written", request: written },
    shown: {
      title: refine
        ? `Two bots read ${on} first. Then ${designer?.name ?? mate} starts, or you approve sub tasks.`
        : awaited
          ? `Plans ${designer?.name ?? mate} on ${on}, for when ${waits ? taskTitle(waits) : taskName(after!)} is completed.`
          : designer
            ? `${designer.name} writes a design for ${on}. ${mate} builds it once it is approved.`
            : author
              ? `Sends ${on} to the agent that wrote it: ${use}.`
              : accepted
                ? `Starts ${mate} to ${on}.`
                : `Starts ${mate} on ${on}: ${use}.`,
      lines: [
        ...(accepted ? [accepted.line] : []),
        ...(designer && drawer
          ? [`Design: ${botUse(designer, "architect")} · ${drawer.line}`]
          : []),
        `${designer ? "Build" : "Agent"}: ${bot ? botUse(bot, profile) : use}${worker ? " · " + worker.line : ""}`,
        ...(places.length > 1 || computer
          ? [computerLine(overview, computer)]
          : []),
        author
          ? "It continues its conversation, with its current model."
          : worktreeId
            ? "It works in the worktree of the pull request."
            : "It works in a new worktree.",
        ...(comments
          ? [
              `Its review is posted on ${codeName()} as ${comments.account}, and ${readersInShort[comments.audience]}.`,
            ]
          : []),
        ...(asked.related ? ["It also reads the related tasks."] : []),
        ...(note ? [`Note: ${note}`] : []),
        ...given.flatMap((one) => textLine(one)),
        ...teamLines(team, overview, mate, {
          comments: poster,
          steps: built.steps,
        }),
      ],
      warnings: warningsOf(facts, {
        ...{ author, awaited, evaluated, profile, team },
        shared: !!worktreeId,
        undesigned,
      }),
      prompts: [
        ...built.prompts.map(({ name, text }) => ({ name, text })),
        // Ducky adds it to the prompt of each agent.
        ...given.map(({ taskId, text }) => ({
          ...{ name: "Text of " + taskName(taskId), text },
        })),
      ],
    },
    passing: quotas
      ? quotaWarnings(used, {
          ...{ quotas, later: !!awaited },
          limit: (overview.limits ?? firstLimits).account,
        }).map(({ text }) => text)
      : [],
    seen: {
      // A digest can be the text itself, and a record keeps what was seen for a day.
      ...Object.fromEntries(
        texts.map((one) => ["text " + one.taskId, hashOf(one.digest)]),
      ),
      ...(account && { account }),
      ...(pr && { head: pr.headRefOid }),
    },
    target: accepted
      ? accepted.target
      : written
        ? `idea ${project.id} ${hashOf(written.text)}`
        : task
          ? "task " + task.id
          : "pull " + pr!.url,
    done: awaited
      ? "Planned. It starts when the other task is completed."
      : refine
        ? "Two bots read the task first."
        : designer
          ? "The design started."
          : author
            ? "Sent to the agent."
            : (accepted?.done ?? "The agent started."),
  };
}

// How a start ended, and what a script needs of it.
export const ofLaunch: Pick<Action, "happened" | "result"> = {
  async happened({ plans, projects, splits, written }, record) {
    const { ids, path } = record;
    const launch = projects.assignment(launchOf(record));
    const end = launch
      ? launchEnd(launch)
      : (path === "/api/plans" && plans.get(ids.launch)) ||
          (path === "/api/splits" &&
            splits.list().some((s) => s.asked === ids.launch))
        ? "done"
        : "nothing";
    return end === "nothing" && ids.work && written.get(workId(ids.work))
      ? "saved"
      : end;
  },
  result(record, answer) {
    const { ids, target } = record;
    const launch = (answer?.body as { assignment?: Assignment } | undefined)
      ?.assignment;
    const [kind, taskId] = target.split(" ");
    const task =
      kind === "task" ? taskId : kind === "idea" ? workId(ids.work) : undefined;
    return {
      launch: launchOf(record),
      ...(task && { task }),
      ...(launch?.agentId && { agent: launch.agentId }),
    };
  },
};

export const start = define<Input>({
  ...{ name: "start", command: "start", values: ["task"], needsCode: true },
  about: "Starts an agent on a task, a pull request or an idea.",
  path: [
    ...["/api/launch", "/api/designs", "/api/splits", "/api/plans"],
    "/api/written",
  ],
  input: startInput,
  draft: (ducky, project, asked, id) => draftStart(ducky, project, asked, id),
  keeps: ["work"],
  ...ofLaunch,
});

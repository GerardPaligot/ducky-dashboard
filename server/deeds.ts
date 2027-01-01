// What the conversation of a task reads from Ducky, and what it does there when the owner
// asks.
import { launchBranch } from "../shared/launch.ts";
import { homeOf } from "../services/none/index.ts";
import { codeName } from "../services/index.ts";
import {
  askingBlock,
  blockState,
  canCheckAgain,
  goOnText,
  tailOf,
  withUnsent,
} from "../shared/blocked.ts";
import { designLabel, needsReview } from "../shared/designs.ts";
import { checkState, lastCheck, repairGoal } from "../shared/final.ts";
import { cleanupGoal } from "../shared/garden.ts";
import { lessonsGoal } from "../shared/lessons.ts";
import { taskPRs } from "../shared/links.ts";
import { whyNoMerge, whyNoMergeNow } from "../shared/proofs.ts";
import { hasCode } from "../shared/tasks.ts";
import { type Check } from "../shared/schema/checks.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import {
  type Talk,
  type TalkAction,
  type TalkRequest,
} from "../shared/schema/talks.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { deedNames, isOfDucky, talkJob, talkPath } from "../shared/talks.ts";
import { mergesItself } from "../shared/workflows-deciders.ts";
import { showRun } from "../shared/workflows-runs.ts";
import { stepNames } from "../shared/workflows-words.ts";
import { type TalkKey } from "./access.ts";
import { historyOf } from "./blocks.ts";
import { type Context } from "./context.ts";
import { designHistory } from "./design-checks.ts";
import { withoutAddresses } from "./leads.ts";
import { type Catalog } from "./orchestrators/index.ts";
import {
  describeProof,
  factsOf,
  listOf,
  problemsInList,
  saveList,
} from "./proofs.ts";
import { describeReports, describeSkipped } from "./reports.ts";
import { describeFinding, incorrect, uncheckedTitles } from "./reviews.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { lastMessage, liveTalk, notChecked, wasMerged } from "./talks.ts";
import { describeEarlier, howToAnswer, wordsOf } from "./verdicts.ts";
import { workAt } from "./works.ts";
import { alone } from "./worktrees.ts";
import { rootOfWork } from "./located.ts";

const answersPath = talkPath + "/answers/";

const over = () =>
  refuse(
    401,
    "The task is over, or another conversation took the place of this one, so this key opens nothing any more. Tell the owner.",
  );

type Found = {
  talk: Talk;
  agent: Catalog["agents"][number];
  catalog: Catalog;
  project: DuckyProject;
};

// Whoever has the key of a conversation that is at rest is not that conversation.
const atRest = () =>
  refuse(
    409,
    "Ducky does not see that this conversation works now. Try again in a minute. If it still refuses, tell the owner.",
  );

async function find(
  ducky: Context,
  key: TalkKey,
): Promise<
  { found: Found; refused?: undefined } | { found?: undefined; refused: Answer }
> {
  const { directory, projects } = ducky;
  const catalog = await directory();
  const talk = liveTalk(ducky, key.work);
  const project = projects.list().find((p) => p.id === talk?.projectId);
  if (talk?.id !== key.talkId || !project) return { refused: over() };
  try {
    if (await wasMerged(ducky, ducky.services, talk.work, project))
      return { refused: over() };
  } catch {
    return { refused: refuse(502, notChecked) };
  }
  const agentId = projects.assignment(talk.id)?.agentId;
  // Its tool can confirm the start after its first request.
  const agent = catalog.agents.find((a) => a.id === agentId);
  return agent && ["running", "waiting"].includes(agent.status)
    ? { found: { talk, agent, catalog, project } }
    : { refused: atRest() };
}

// The agents of the task, each once with what it was last asked to do.
function agentsOf(
  { designs, projects }: Context,
  { work }: Talk,
  { agents }: Catalog,
): { agent: Catalog["agents"][number]; launch: Assignment }[] {
  const last = new Map<string, Assignment>();
  const own = [work, designs.ofWork(work)?.id];
  for (const a of projects.allAssignments()) {
    if (!own.includes(a.requestId) && a.workflow !== work) continue;
    const id = a.agentId ?? a.existingAgentId;
    const known = id && last.get(id);
    if (
      id &&
      (!known || Date.parse(known.createdAt) <= Date.parse(a.createdAt))
    )
      last.set(id, a);
  }
  return [...last].flatMap(([id, launch]) => {
    const agent = agents.find((a) => a.id === id);
    return agent && agent.talk === undefined && launch.profile !== talkJob
      ? [{ agent, launch }]
      : [];
  });
}

const again = { do: "again", once: "…" };

export const howToAct = {
  send: `POST ${talkPath} as JSON, one of these, only when the owner asks for it in this conversation.`,
  once: "Your own word for this action, such as send-1. If you lost the answer, send exactly the same again: Ducky does it once.",
  message: {
    ...{ do: "send", once: "…", message: "…" },
    about:
      "For the author, when the final check waits for the owner, or for the agent that is blocked.",
  },
  check: {
    ...{ do: "check", once: "…", message: "…" },
    about:
      "Another final check of the work, when the last one waits for the owner, or when the agent that got the work back is blocked and has nothing left to do. The message is optional, for who checks.",
  },
  answer: {
    ...{ do: "answer", once: "…", answer: "<merge or back, as in `answers`>" },
    about:
      "Takes the place of your last answer, for the same commit, once the owner answered your question or said that it can be merged.",
  },
  again: { ...again, about: "Starts again what failed." },
  resume: { ...again, do: "resume", about: "Continues a stopped workflow." },
  stop: { ...again, do: "stop", about: "Ends the workflow of this task." },
  answers: { merge: howToAnswer.merge, back: howToAnswer.back },
  proof: howToAnswer.proof,
  rules: [
    "Ducky does the same checks as the buttons of the page, and says why it refuses. Then tell the owner, and try nothing else.",
    "In the answer merge, `proof` is the whole list of the success criteria, in the form of `proof`. Without it, the list of the last final check counts. While a criterion does not work, only the owner can merge, with the button of the task.",
    "You merge nothing. After the answer merge, Ducky does its own checks, and the project says who merges.",
  ],
};

const whereIs = (run: Run) => {
  const { state } = run;
  const asked = askingBlock(run);
  return {
    state: run.dismissed ? "over" : state.kind,
    step: "step" in state ? stepNames[state.step] : undefined,
    says:
      "note" in state
        ? state.note
        : "reason" in state
          ? state.reason
          : undefined,
    waitsForTheOwner: (state.kind === "waiting" && state.you) || undefined,
    aBlockedAgentAsks: asked && (asked.asks.question ?? asked.asks.reason),
  };
};

// The design that the code of this task follows, or waits for.
async function designAt(
  { designEngine, designs }: Context,
  { work }: Talk,
  catalog: Catalog,
) {
  const design = designs.ofWork(work);
  if (!design) return;
  const shown = await designEngine
    .view(design.id, catalog)
    .catch(() => undefined);
  const { detail, label } = shown ? designLabel(shown) : {};
  return {
    ...{ file: design.path, state: label, says: detail },
    waitsForTheOwner: (shown && needsReview(shown)) || undefined,
    earlier: designHistory(design),
  };
}

export async function describeTalk(
  ducky: Context,
  key: TalkKey,
): Promise<Answer> {
  const { found, refused } = await find(ducky, key);
  if (!found) return refused;
  const { talk, catalog, project } = found;
  const { bots, checks, local, projects, services, workflows } = ducky;
  const run = workflows.run(talk.work);
  const stays = run ? run.next.local?.stays : !hasCode(project);
  const design = await designAt(ducky, talk, catalog);
  const designed = ducky.designs.ofWork(talk.work)?.blocks;
  const blocks =
    designed || run?.blocks
      ? [...(designed ?? []), ...(run?.blocks ?? [])]
      : undefined;
  const data = run
    ? undefined
    : await ducky.readProject(talk.projectId).then(
        (read) => read.data,
        () => null,
      );
  const pull =
    run?.pull ??
    (data && talk.taskId ? taskPRs(talk.taskId, data).at(0) : undefined);
  const pr =
    pull &&
    (await services
      .readOpenPR(project.repository, pull.number)
      .catch(() => undefined));
  const shown =
    run && showRun(run, (id) => !!projects.assignment(id), undefined);
  const saved = {
    bots: bots.list(),
    workflows: {
      ...{ saved: workflows.list(), runs: [] },
      merging: checks.merging(),
    },
  };
  const notRead = [
    data === null && "Ducky could not read the lists of the project.",
    pull &&
      !pr &&
      `Ducky could not read the pull request on ${codeName(project.repository)}.`,
    pr?.ci === "unknown" && "Ducky could not read the result of CI.",
    pr &&
      pr.unresolved === undefined &&
      "Ducky could not read which comments are open.",
    catalog.errors.length > 0 &&
      `Ducky could not list the agents of ${catalog.errors.map((id) => orchestratorNames[id]).join(" and ")}.`,
  ].filter((text) => typeof text === "string");
  const reports =
    run &&
    (await describeReports(
      ...([ducky, run, project] as const),
      pr?.headRefOid ?? lastCheck(run)?.head ?? run.local?.commit,
    ).catch(() => undefined));
  if (run && !reports)
    notRead.push("Ducky could not read the reports of the bots.");
  let proof: ReturnType<typeof describeProof> | undefined;
  try {
    proof =
      run &&
      describeProof(
        ...([ducky, run] as const),
        pr?.headRefOid ?? lastCheck(run)?.head ?? run.local?.commit,
      );
  } catch {
    notRead.push("Ducky could not read the list of the success criteria.");
  }
  const { address } = ducky;
  return ok(
    withoutAddresses({
      readAt: new Date().toISOString(),
      notRead,
      ...(talk.taskId
        ? { task: { id: talk.taskId, title: talk.title } }
        : {
            goal: !run?.lessons
              ? repairGoal
              : ducky.garden.cleanups.get(run.lessons)
                ? cleanupGoal
                : lessonsGoal,
          }),
      project: {
        ...{ name: project.name, repository: homeOf(project.repository) },
        whoMerges:
          !stays &&
          mergesItself(project.sourceId, saved) &&
          !run?.next.final?.byYou
            ? "Ducky, after the answer merge of the final check and its own checks. Else the owner."
            : "The owner",
      },
      workflow: run
        ? whereIs(run)
        : projects.assignment(talk.work)
          ? "This task follows no workflow, so you can only read here and talk with the owner."
          : "The code of this task did not start yet. You can read here, talk with the owner, and send an answer to its designer when it asks the owner something.",
      design,
      steps: shown?.steps.map((step) => ({
        name: stepNames[step.id],
        does: step.use && profileOf(step.use).use,
        started: !!step.requestId && !!projects.assignment(step.requestId),
        review: step.review,
      })),
      agents: agentsOf(ducky, talk, catalog).map(({ agent, launch }) => ({
        does: profileOf(launch.profile).use,
        status: agent.status,
        lastAnswer: address() + answersPath + encodeURIComponent(agent.id),
      })),
      pullRequest: pull && {
        ...{ number: pull.number, url: pull.url },
        ...{ commit: pr?.headRefOid, ci: pr && (pr.ci ?? "none") },
        failedChecks: pr?.checks
          ?.filter((c) => c.status === "failed")
          .map((c) => c.name),
        ...{ openComments: pr?.unresolved, conflicts: pr?.conflicts },
      },
      findings: run?.next.local && local.findings(run.id).map(describeFinding),
      ...{ reports, proof },
      skippedReviewers: run && describeSkipped(ducky, run),
      finalChecks: run?.checks?.map(describeEarlier),
      blockedAgents:
        blocks &&
        withUnsent(blocks, (id) => !!projects.assignment(id))
          .filter((b) => blockState(b).kind !== "looking")
          .map(historyOf),
      doneInThisConversation: actionsOf(ducky, talk),
      how: howToAct,
    }),
  );
}

// Those of every conversation of the task, because another one can have taken its place.
const actionsOf = ({ talks }: Pick<Context, "talks">, { work }: Talk) =>
  talks
    .of(work)
    .flatMap((t) => t.actions)
    .map(({ at, do: deed, text }) => ({ at, what: deedNames[deed], text }));

// What is enough to know what an agent did.
const longestAnswer = 20_000;

// The last answer of one agent of this task.
export async function describeAnswer(
  ducky: Context,
  key: TalkKey,
  id: string,
): Promise<Answer> {
  const { found, refused } = await find(ducky, key);
  if (!found) return refused;
  const one = agentsOf(ducky, found.talk, found.catalog).find(
    ({ agent }) => agent.id === id,
  );
  if (!one) return refuse(404, "This task has no such agent.");
  const { orchestrator, status } = one.agent;
  return ducky.services.orchestrators
    .find((o) => o.id === orchestrator)!
    .answer(id)
    .then(
      ({ text, whole }) =>
        ok(
          withoutAddresses({
            ...{ status, whole, text: text && tailOf(text, longestAnswer) },
          }),
        ),
      () =>
        refuse(
          502,
          `${orchestratorNames[orchestrator]} did not give this answer.`,
        ),
    );
}

const notYours =
  "Ducky cannot tell that a message of the owner began this turn, so it does nothing. Ask the owner to write again what they want.";

// Why nothing can be done in this turn. A turn that Ducky began only gives the answer that it
// asked for.
async function whyNot(
  ducky: Context,
  { agent, talk }: Found,
): Promise<string | undefined> {
  const { asker } = ducky.services.orchestrators.find(
    (o) => o.id === agent.orchestrator,
  )!;
  const asked = await asker?.(agent.id).catch(() => undefined);
  // A new message of the owner would change nothing.
  if (!asked)
    return `Ducky could not read in ${orchestratorNames[agent.orchestrator]} who began this turn, so it does nothing. Tell the owner to use the buttons of the task on the page of Ducky.`;
  const { sure, text } = asked;
  if (text === undefined) return notYours;
  if (isOfDucky(text))
    return "A message of Ducky began this turn. Only give the answer that it asks for. The owner can ask for more in a message of their own.";
  // A message in the middle of that turn looks the same there.
  if (!sure && !lastMessage(ducky, talk)?.ended) return notYours;
}

const changed = (status: Answer) => {
  const { error } = status.body as { error?: string };
  return refuse(
    status.status,
    `${error ?? "Ducky refused."} Read the state of the task again.`,
  );
};

// Does it, or says why not. Each one is a click of the page.
async function perform(
  ducky: Context,
  { project, talk }: Found,
  request: TalkRequest,
): Promise<Answer> {
  const { services, workflowEngine, workflows } = ducky;
  const run = workAt(ducky, talk.work);
  if (!run)
    return refuse(
      409,
      "This task follows no workflow, so Ducky has nothing to do there. The owner can start an agent on its page.",
    );
  if (request.do !== "send" && !workflows.run(run.id))
    return refuse(
      409,
      "The task is still at its design. You can only send an answer to its designer.",
    );
  const { id, state } = run;
  const last = lastCheck(run);
  const checked = last && checkState(last);
  // The last check waits for the owner, as when the page shows its buttons.
  const waits =
    state.kind === "ready" &&
    (checked?.kind === "merge" || checked?.kind === "asks");
  const asking = askingBlock(run);
  const handle = async (value: Parameters<typeof workflowEngine.handle>[0]) => {
    const answer = await workflowEngine.handle(value, true);
    return answer.status === 200 ? answer : changed(answer);
  };
  switch (request.do) {
    case "send": {
      const { message: text } = request;
      if (asking)
        return handle({
          ...{ type: "answer", id, block: asking.block.id },
          answers: [text],
        });
      if (waits)
        return handle({ type: "reply", id, check: last!.requestId, text });
      return refuse(
        409,
        "Ducky can only write to an agent that is blocked, or to the author when the final check waits for the owner. The owner can write to an agent in its tool.",
      );
    }
    case "check":
      if (asking && canCheckAgain(asking.block, run.next.local))
        return handle({
          ...{ type: "nothingLeft", id, block: asking.block.id },
          text: request.message,
        });
      return waits
        ? handle({
            ...{ type: "recheck", id, check: last!.requestId },
            text: request.message,
          })
        : refuse(
            409,
            last
              ? "The final check does not wait for the owner now."
              : "The work did not reach its final check yet. Ducky starts it by itself.",
          );
    case "answer": {
      const { answer } = request;
      if (answer.answer === "ask")
        return refuse(
          409,
          "The owner is here. Ask them, then send merge or back.",
        );
      if (answer.answer === "review")
        return refuse(
          409,
          "Only a final check can ask a reviewer. Send back what is missing, or ask for a new check.",
        );
      if (!waits || !last!.answer)
        return refuse(
          409,
          "You have no answer that waits for the owner, so there is nothing to change. A new check can give one.",
        );
      if (isUnchecked(last!))
        return refuse(
          409,
          "The work changed since your answer. Ask for a new check instead.",
        );
      if (answer.commit !== last!.head)
        return refuse(
          409,
          `Your last answer is about the commit ${last!.head}.`,
        );
      const { stays } = run.next.local ?? {};
      const work = stays ? "work" : "pull request";
      const head = await (
        stays
          ? services.git.commitAt(
              rootOfWork(ducky.projects, project, run.id),
              "refs/heads/" + (run.local?.end?.branch ?? launchBranch(run.id)),
            )
          : services
              .readOpenPR(project.repository, run.pull!.number)
              .then((pr) => pr?.headRefOid)
      ).catch(() => null);
      if (head === null)
        return refuse(502, `Ducky could not read the ${work}. Try again.`);
      if (head !== last!.head)
        return refuse(
          409,
          `The ${work} has another commit now, so it needs a new check.`,
        );
      const facts = await factsOf(
        ...([ducky, run, answer.commit, answer.proof] as const),
      );
      if (!facts) return uncheckedTitles(project);
      const list = listOf(ducky, run);
      const { proof } = answer;
      const merges = answer.answer === "merge";
      const problems = proof
        ? [
            ...problemsInList(proof, list, facts),
            ...(merges ? whyNoMerge(proof) : []),
          ]
        : merges
          ? whyNoMergeNow(list, list.last)
          : [];
      if (problems.length)
        return incorrect(
          (proof ?? list.rows).some(
            (r) => "state" in r && r.state === "does not work",
          )
            ? "A criterion does not work, so Ducky did not take this answer. The owner can merge it with the button of the task."
            : "Ducky did not take this answer. Correct it and send it again.",
          ...([problems, howToAct] as const),
        );
      if (proof)
        saveList(
          ducky,
          { runId: id, requestId: last!.requestId },
          { commit: answer.commit, sent: proof, list },
        );
      const done = workflowEngine.replaceAnswer(id, last!.requestId, {
        ...wordsOf(answer),
        ...{ at: new Date().toISOString(), talk: true },
      });
      return done.status === 200 ? done : changed(done);
    }
    case "again": {
      if (asking)
        return asking.block.failed
          ? handle({
              ...{ type: "answer", id, block: asking.block.id },
              answers: [asking.asks.message ?? goOnText],
            })
          : refuse(
              409,
              "This agent asks something. Send it an answer instead.",
            );
      const sent = run.local?.sends?.at(-1);
      if (state.kind === "waiting" && state.step === "fix" && state.you && sent)
        return handle({ type: "resend", id, send: sent.requestId });
      if (waits && !last!.answer)
        return handle({ type: "recheck", id, check: last!.requestId });
      if (state.kind !== "stopped")
        return refuse(409, "No step of this task failed.");
      const answer = await workflowEngine.startAgain(id);
      return answer.status === 200 ? answer : changed(answer);
    }
    case "resume":
      return state.kind === "stopped"
        ? handle({ type: "resume", id })
        : refuse(409, "The workflow of this task is not stopped.");
    case "stop":
      return handle({ type: "stop", id });
  }
}

// Ducky asks the owner about something that the answer knows nothing of.
const isUnchecked = ({ events }: Check) => {
  const event = events.at(-1);
  return event?.kind === "asked" && !!event.unchecked;
};

const textOf = (request: TalkRequest) =>
  request.do === "answer"
    ? request.answer.reason
    : "message" in request
      ? request.message
      : undefined;

const isSame = (known: TalkAction, request: TalkRequest) =>
  known.do === request.do &&
  known.text === textOf(request) &&
  known.answer ===
    (request.do === "answer" ? request.answer.answer : undefined);

const done = {
  ok: true,
  next: "Ducky did it. What follows comes at its next look, in a minute at most.",
};

// One action at a time, and each one once.
export const act = (ducky: Context, key: TalkKey, request: TalkRequest) =>
  alone("talk " + key.talkId, async (): Promise<Answer> => {
    const { talks } = ducky;
    // Another conversation can choose the same word.
    const known = talks
      .of(key.work)
      .find((t) => t.id === key.talkId)
      ?.actions.find((a) => a.once === request.once);
    if (known)
      return isSame(known, request)
        ? ok(done)
        : refuse(409, "You used this word in `once` for another action.");
    const { found, refused } = await find(ducky, key);
    if (!found) return refused;
    const reason = await whyNot(ducky, found);
    if (reason) return refuse(409, reason);
    const answer = await perform(ducky, found, request);
    if (answer.status !== 200) return answer;
    talks.act(key.talkId, {
      ...{ at: new Date().toISOString(), do: request.do, once: request.once },
      text: textOf(request),
      ...(request.do === "answer" &&
        request.answer.answer !== "ask" &&
        request.answer.answer !== "review" && {
          answer: request.answer.answer,
        }),
    });
    return ok(done);
  });

// What the agent of a final check reads, and its one answer.
import { codeName } from "../services/index.ts";
import { isDeepStrictEqual } from "node:util";
import { howToAsk } from "../shared/asking.ts";
import {
  checkPath,
  checkState,
  lastCheck,
  repairGoal,
} from "../shared/final.ts";
import { acceptedIn, lessonsGoal } from "../shared/lessons.ts";
import {
  decisionLimits,
  reasonLimit,
  type Check,
  type Verdict,
} from "../shared/schema/checks.ts";
import { importance } from "../shared/schema/results.ts";
import { type Screenshot } from "../shared/schema/screenshots.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { countFindings } from "../shared/local.ts";
import { type CheckKey } from "./access.ts";
import { type Context } from "./context.ts";
import { stampOf } from "./findings.ts";
import { hashOf, withoutAddresses } from "./leads.ts";
import { describeFinding } from "./reviews.ts";
import { ok, refuse, type Answer, type Picture } from "./route.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Stores } from "./storage/index.ts";
import { isAtWork } from "./turns.ts";

// The check that this key belongs to, as long as it is the last one of its workflow.
export function findCheck(
  { checks, workflows }: Pick<Stores, "checks" | "workflows">,
  key: string,
): CheckKey | undefined {
  const requestId = checks.ownerOf(hashOf(key));
  const run =
    requestId &&
    workflows.runs().find((r) => lastCheck(r)?.requestId === requestId);
  return run ? { runId: run.id, requestId } : undefined;
}

const always = { commit: "<commit>", reason: "…", decisions: ["…"] };

export const howToAnswer = {
  send: "One of these as JSON, once.",
  merge: { answer: "merge", ...always },
  back: { answer: "back", to: '"findings" or "ci"', ...always },
  ask: {
    ...{ answer: "ask", because: howToAsk.because },
    ...{ ...always, question: "…" },
    recommend: { do: "merge or send", message: "…" },
  },
  because: howToAsk.reasons,
  more: {
    message: "In recommend, only with send: what the author gets.",
    question: "With back, for the owner once nothing is left to fix.",
    toTry:
      "With merge or ask, what you could not check and only the owner can, such as on a phone. Leave it out for a doubt or a choice, which goes in decisions.",
  },
  findings: [{ ids: ["<id>"], value: importance.options.join(" or ") }],
  rules: [
    "The commit is the head of the pull request that you checked.",
    "Ducky refuses ask without one of the reasons in `because`. For anything else, decide yourself with merge or back.",
    `Each text has at most ${reasonLimit} characters. \`decisions\` has at most ${decisionLimits.count} sentences of ${decisionLimits.length} characters, and is empty if you decided nothing.`,
    "The images show the change as a test took them. Download each one with the same header to a temporary folder outside the worktree, then delete it. They prove nothing alone, and those of another commit can be wrong.",
    'Judge each finding by the problem in the code and not by what became of it. The value is "bug" for a real bug, "test" for a missing test, "improvement" for a small improvement, or "none" for no value. One row is one problem, with the IDs of every finding about it, also from another reviewer.',
    "With `findings`, each finding of the list is in one row at most. Ducky reads this part alone, so an error in it changes nothing else.",
  ],
};

const over = () =>
  refuse(401, "This check is over, so its answer changes nothing. Stop here.");

// The run that still waits for the answer of this check.
function waitingFor(
  { workflows }: Pick<Context, "workflows">,
  { runId, requestId }: CheckKey,
): { run: Run; check: Check } | undefined {
  const run = workflows.run(runId);
  const check = run && lastCheck(run);
  return check?.requestId === requestId &&
    checkState(check).kind === "checking" &&
    !run!.dismissed &&
    run!.state.kind === "waiting"
    ? { run: run!, check }
    : undefined;
}

// Whoever has the key of an agent that ended is not that agent.
async function isAlive(
  ducky: Context,
  { requestId }: CheckKey,
  catalog?: Catalog,
) {
  const turn = await ducky.workflowEngine.turnOf(
    ducky.projects.assignment(requestId),
    catalog ?? (await ducky.directory()),
  );
  return isAtWork(turn);
}

// How long an answer about an agent also counts for the images.
const aliveFor = 60_000;

type Seen = { at: number; alive: Promise<boolean> };

const seen = new WeakMap<Context, Map<string, Seen>>();

// A check loads many images at once, and each question would list every agent of the tools.
function wasAlive(ducky: Context, key: CheckKey, catalog?: Catalog) {
  const known = seen.get(ducky) ?? new Map<string, Seen>();
  seen.set(ducky, known);
  const now = Date.now();
  for (const [id, { at }] of known) if (now - at >= aliveFor) known.delete(id);
  const last = known.get(key.requestId);
  if (last && !catalog) return last.alive;
  const alive = isAlive(ducky, key, catalog);
  known.set(key.requestId, { at: now, alive });
  // Only a yes is worth keeping.
  const forget = () => known.delete(key.requestId);
  void alive.then((yes) => yes || forget(), forget);
  return alive;
}

// The answer as Ducky keeps it. What the findings are worth is kept elsewhere.
export const wordsOf = ({
  answer: kind,
  commit: _,
  findings: __,
  ...words
}: Verdict) => ({
  kind,
  ...words,
});

function sameAnswer({ answer, head }: Check, value: Verdict) {
  const { at: _, ...known } = answer!;
  return value.commit === head && isDeepStrictEqual(known, wordsOf(value));
}

export async function receiveVerdict(
  ducky: Context,
  key: CheckKey,
  value: Verdict,
): Promise<Answer> {
  // The first answer counts. The same one again is a retry after a lost response.
  const known = () => {
    const run = ducky.workflows.run(key.runId);
    const check = run?.checks?.find((c) => c.requestId === key.requestId);
    if (!check?.answer) return;
    return sameAnswer(check, value)
      ? ok()
      : refuse(409, "Ducky already has another answer of this check.");
  };
  const before = known();
  if (before) return before;
  if (!waitingFor(ducky, key) || !(await isAlive(ducky, key))) return over();
  // Something can have happened while the tools answered.
  const meanwhile = known();
  if (meanwhile) return meanwhile;
  const found = waitingFor(ducky, key);
  if (!found) return over();
  if (value.commit !== found.check.head)
    return refuse(
      409,
      `This check is about the commit ${found.check.head}. Ducky did not take the answer.`,
    );
  const { findings } = value;
  try {
    if (findings !== undefined) ducky.resultEngine.judge(found.run, findings);
  } catch {
    process.stderr.write("Ducky could not note what the findings are worth.\n");
  }
  ducky.workflows.answer(key.runId, key.requestId, {
    ...wordsOf(value),
    at: new Date().toISOString(),
  });
  return ok();
}

export const describeEarlier = ({ head, answer, events }: Check) => ({
  commit: head,
  answer: answer?.kind ?? "none",
  ...{ reason: answer?.reason, question: answer?.question },
  ...{ because: answer?.because, decisions: answer?.decisions },
  // Without another check, after what the owner said there.
  changedInTheConversation: answer?.talk,
  then: events.map((event) => ({
    what: event.kind,
    to: event.kind === "sent" ? event.to : undefined,
    fromTheOwner: "text" in event && !event.talk ? event.text : undefined,
    // The owner asked for it in the conversation of the task, in other words.
    askedInTheConversation:
      "talk" in event && event.talk ? (event.text ?? true) : undefined,
    reason:
      event.kind === "asked"
        ? event.reason
        : event.kind === "again"
          ? event.failed
          : undefined,
  })),
});

const imagesPath = checkPath + "/screenshots/";

// The images of its pull request, at addresses that its key opens.
function describeImages(
  { address, screenshots }: Context,
  url: string,
  head: string,
) {
  const record = screenshots.of(url)?.record;
  if (!record?.pairs.length) return;
  const { commit, note, pairs } = record;
  const at = (image?: Screenshot) =>
    image && address() + imagesPath + image.src.split("/").at(-1);
  return {
    ...{ commit, ofThisCommit: commit === head, note },
    pairs: pairs.map(({ before, after, ...pair }) => ({
      ...pair,
      ...{ before: at(before), after: at(after) },
    })),
  };
}

// One image, for the check of its pull request only.
export async function showImage(
  ducky: Context,
  key: CheckKey,
  id: string,
): Promise<Answer | Picture> {
  if (!waitingFor(ducky, key) || !(await wasAlive(ducky, key))) return over();
  const url = waitingFor(ducky, key)?.run.pull?.url;
  const image = ducky.screenshots.image(id);
  return url && image?.url === url.toLowerCase()
    ? image
    : refuse(404, "This check has no such image.");
}

export async function describeCheck(
  ducky: Context,
  key: CheckKey,
): Promise<Answer> {
  if (!waitingFor(ducky, key)) return over();
  const catalog = await ducky.directory();
  if (!(await wasAlive(ducky, key, catalog))) return over();
  const { projects, services } = ducky;
  // The test can have ended just before.
  await ducky.images.collect(catalog).catch(() => {});
  const { run, check } = waitingFor(ducky, key) ?? {};
  const project = projects.list().find((p) => p.id === run?.projectId);
  const stays = run?.next.local?.stays;
  if (!run || !(run.pull || stays) || !check || !project) return over();
  const { pull } = run;
  const pr =
    pull &&
    (await services
      .readOpenPR(project.repository, pull.number)
      .catch(() => undefined));
  const work = {
    ...{ agents: catalog.agents, errors: {} },
    ...{ assignments: projects.allAssignments(), projects: projects.list() },
  };
  const findings =
    pull &&
    (await ducky.resultEngine
      .toJudge(pull, project, pr && stampOf(pr, work))
      .catch(() => undefined));
  let images: ReturnType<typeof describeImages> | "unread";
  try {
    images = pull && describeImages(ducky, pull.url, check.head);
  } catch {
    images = "unread";
  }
  // One that the owner started later can have read a newer commit.
  const [lastReview] = (run.next.review ?? [])
    .flatMap((r) => projects.assignment(r.requestId) ?? [])
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const notRead = [
    pull &&
      !pr &&
      `Ducky could not read the pull request on ${codeName(project.repository)}.`,
    pr?.ci === "unknown" && "Ducky could not read the result of CI.",
    pr &&
      pr.unresolved === undefined &&
      "Ducky could not read which comments are open.",
    // Those of other work are all in `review`.
    pull &&
      !findings &&
      "Ducky could not list the findings. Answer without them.",
    images === "unread" &&
      "Ducky could not read the images of the test. Answer without them.",
  ].filter((text) => typeof text === "string");
  return ok(
    withoutAddresses({
      readAt: new Date().toISOString(),
      notRead,
      ...(run.taskId
        ? {
            task: {
              ...{ id: run.taskId, title: run.title },
              // Nobody can read it anywhere else.
              text: services.writtenTasks(run.taskId).at(0)?.text,
            },
          }
        : run.lessons
          ? {
              goal: lessonsGoal,
              rules: acceptedIn(
                ducky.lessons.get(run.lessons) ?? { rules: [] },
              ).map(({ file, text, type, ...rule }) => ({
                ...{ type, text, file },
                how: "how" in rule ? rule.how : undefined,
              })),
            }
          : { goal: repairGoal, failedCommit: run.repair }),
      // It stays on this Mac, so it has no pull request and no CI.
      work: stays && {
        ...{ commit: check.head, startsAt: run.local?.start },
        ...{ defaultBranch: check.base, ci: "none" },
      },
      pullRequest: pull && {
        ...{ number: pull.number, url: pull.url },
        repository: project.repository,
        // What the answer is about, and what the code service has now.
        ...{ commit: check.head, base: check.base, headNow: pr?.headRefOid },
        ci: pr && (pr.ci ?? "none"),
        failedChecks: pr?.checks
          ?.filter((c) => c.status === "failed")
          .map((c) => c.name),
        ...{ openComments: pr?.unresolved, conflicts: pr?.conflicts },
      },
      screenshots: images === "unread" ? undefined : images,
      // Before the code service had the work.
      review: run.next.local && {
        ...countFindings(ducky.local.findings(run.id)),
        findings: ducky.local.findings(run.id).map(describeFinding),
        notes: ducky.local.reviews(run.id).flatMap((r) => r.note ?? []),
      },
      findings,
      reviewedCommit:
        lastReview?.revision ?? "No reviewer of the workflow read it.",
      earlierAnswers: run.checks!.slice(0, -1).map(describeEarlier),
      how: howToAnswer,
    }),
  );
}

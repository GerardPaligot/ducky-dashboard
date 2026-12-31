import { z } from "zod";
import { startsWithin } from "../../shared/health.ts";
import { commitId } from "../../shared/schema/basics.ts";
import { type Health, type HealthState } from "../../shared/schema/health.ts";
import { Refusal } from "../../server/refusal.ts";
import { byKey, quietly, type Late } from "../../server/sources/cache.ts";
import { graphql } from "./api.ts";
import { isRepository } from "./index.ts";
import { wrote } from "../../server/sources/roles.ts";
import { explain } from "../../server/sources/problems.ts";
import { type Read } from "../../server/sources/run.ts";

const time = z.iso.datetime();

const user = z.object({ login: z.string() }).nullable();

const nodes = <Row extends z.ZodType>(row: Row) =>
  z.object({ nodes: z.array(row) });

const checkRun = z.object({
  __typename: z.literal("CheckRun"),
  databaseId: z.number().nullable(),
  name: z.string(),
  status: z.enum([
    "COMPLETED",
    "IN_PROGRESS",
    "PENDING",
    "QUEUED",
    "REQUESTED",
    "WAITING",
  ]),
  conclusion: z
    .enum([
      "ACTION_REQUIRED",
      "CANCELLED",
      "FAILURE",
      "NEUTRAL",
      "SKIPPED",
      "STALE",
      "STARTUP_FAILURE",
      "SUCCESS",
      "TIMED_OUT",
    ])
    .nullable(),
  completedAt: time.nullable(),
  url: z.string(),
  detailsUrl: z.string().nullable(),
  steps: z.object({ totalCount: z.number() }).nullable(),
  annotations: nodes(z.object({ message: z.string() })).nullable(),
  checkSuite: z.object({
    createdAt: time,
    status: z.string(),
    app: z.object({ slug: z.string() }).nullable(),
    workflowRun: z
      .object({
        databaseId: z.number(),
        event: z.string(),
        workflow: z.object({ databaseId: z.number() }),
      })
      .nullable(),
  }),
});

// What another CI service says.
const statusContext = z.object({
  __typename: z.literal("StatusContext"),
  context: z.string(),
  state: z.enum(["ERROR", "EXPECTED", "FAILURE", "PENDING", "SUCCESS"]),
  targetUrl: z.string().nullable(),
  createdAt: time,
});

// Absent when nothing ever checked the commit.
const rollup = z
  .object({
    state: z.string(),
    contexts: z.object({
      totalCount: z.number(),
      nodes: z.array(
        z.discriminatedUnion("__typename", [checkRun, statusContext]),
      ),
    }),
  })
  .nullable();

type Rollup = z.infer<typeof rollup>;

const rollupFields = `statusCheckRollup { state contexts(first: 100) { totalCount nodes {
    __typename
    ... on CheckRun {
      databaseId name status conclusion completedAt url detailsUrl
      steps(first: 1) { totalCount }
      annotations(first: 1) { nodes { message } }
      checkSuite { createdAt status app { slug } workflowRun { databaseId event workflow { databaseId } } }
    }
    ... on StatusContext { context state targetUrl createdAt }
  } } }`;

const historyAnswer = z.object({
  data: z.object({
    viewer: z.object({ login: z.string() }),
    repository: z.object({
      viewerPermission: z.string().nullable(),
      // A repository without a commit has none.
      defaultBranchRef: z
        .object({
          name: z.string(),
          target: z.object({
            // Of the latest commit.
            statusCheckRollup: rollup,
            history: nodes(
              z.object({
                oid: commitId,
                committedDate: time,
                messageHeadline: z.string(),
                author: z.object({ user }).nullable(),
                parents: nodes(z.object({ oid: commitId })),
                statusCheckRollup: z.object({ state: z.string() }).nullable(),
                associatedPullRequests: nodes(
                  z.object({
                    number: z.number(),
                    title: z.string(),
                    url: z.string(),
                    baseRefName: z.string(),
                    mergedAt: time.nullable(),
                    mergedBy: user,
                  }),
                ),
              }),
            ),
          }),
        })
        .nullable(),
    }),
  }),
});

const historyQuery = (
  commits: number,
) => `viewer { login } repository(owner: $owner, name: $name) {
    viewerPermission
    defaultBranchRef { name target { ... on Commit { ${rollupFields} history(first: ${commits}) { nodes {
      oid committedDate messageHeadline author { user { login } }
      parents(first: 1) { nodes { oid } }
      statusCheckRollup { state }
      associatedPullRequests(first: 5) { nodes { number title url baseRefName mergedAt mergedBy { login } } }
    } } } } }
  }`;

type History = z.infer<typeof historyAnswer>;

export const checksAnswer = z.object({
  data: z.object({
    // Null for a commit that a forced push took away.
    repository: z.record(
      z.string(),
      z.object({ statusCheckRollup: rollup }).nullable(),
    ),
  }),
});

export const checksQuery = (commits: string[]) =>
  `repository(owner: $owner, name: $name) { ${commits
    .map(
      (commit) =>
        `c${commit}: object(oid: "${commit}") { ... on Commit { ${rollupFields} } }`,
    )
    .join(" ")} }`;

type Context = NonNullable<Rollup>["contexts"]["nodes"][number];

type CheckRun = z.infer<typeof checkRun>;

// How many older commits one question is about. The first one is often enough.
const batches = { first: 5, next: 20 };

// GitHub refuses to run the checks of an older one again.
const rerunnable = 30 * 24 * 60 * 60_000;

const canWrite = ["ADMIN", "MAINTAIN", "WRITE"];

// GitHub wrote it, so nothing in it can break a line or be endless.
const clean = (text: string, most: number) =>
  text
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim()
    .slice(0, most);

// The commits that came into the default branch, the latest first. Those of a merged
// branch are left out, because their own CI says nothing about it.
export function mainline<
  Row extends { oid: string; parents: { nodes: { oid: string }[] } },
>(all: Row[]) {
  const known = new Map(all.map((commit) => [commit.oid, commit]));
  const found: Row[] = [];
  for (
    let commit = all.at(0);
    commit;
    commit = known.get(commit.parents.nodes[0]?.oid)
  )
    found.push(commit);
  return found;
}

// The list of the default branch. A repository without a commit has none.
const commitsOf = ({ data }: History) =>
  data.repository.defaultBranchRef?.target.history.nodes ?? [];

type Commit = ReturnType<typeof commitsOf>[number];

// The check of a job has the address of the job. A step can make one too, such as a
// report of the tests, and that one never has steps.
const isJob = ({ checkSuite, detailsUrl }: CheckRun) =>
  checkSuite.app?.slug === "github-actions" &&
  /\/actions\/runs\/\d+\/job\//.test(detailsUrl ?? "");

type Outcome =
  | "passed"
  | "ignored"
  | "failed"
  | "cancelled"
  // GitHub refused to start it.
  | "unstarted"
  | "running"
  | "waiting";

function outcomeOf(check: Context): Outcome {
  if (check.__typename === "StatusContext")
    switch (check.state) {
      case "SUCCESS":
        return "passed";
      // The service answered. It does not say if it works already.
      case "PENDING":
        return "running";
      case "EXPECTED":
        return "waiting";
      default:
        return "failed";
    }
  if (check.status !== "COMPLETED")
    return check.status === "IN_PROGRESS" ? "running" : "waiting";
  switch (check.conclusion) {
    case "SUCCESS":
      return "passed";
    case "NEUTRAL":
    case "SKIPPED":
      return "ignored";
    case "CANCELLED":
      return "cancelled";
    case "ACTION_REQUIRED":
    case "STALE":
    case "STARTUP_FAILURE":
      return "unstarted";
    case "FAILURE":
      return isJob(check) && !check.steps?.totalCount ? "unstarted" : "failed";
    case "TIMED_OUT":
      return "failed";
    default:
      throw Error("A check ended without a result");
  }
}

// The latest check of each name in each workflow. The checks of a pull request say
// nothing about the branch, also when it has the same commit.
function latestOf(contexts: Context[]) {
  const latest = new Map<string, Context>();
  const order = (check: Context) =>
    check.__typename === "CheckRun"
      ? (check.databaseId ?? 0)
      : Date.parse(check.createdAt);
  for (const check of contexts) {
    let key: unknown[];
    if (check.__typename === "CheckRun") {
      const { app, workflowRun } = check.checkSuite;
      if (workflowRun?.event.startsWith("pull_request")) continue;
      key = [
        ...[app?.slug, workflowRun?.workflow.databaseId, workflowRun?.event],
        check.name,
      ];
    } else key = [check.context];
    const name = JSON.stringify(key);
    const known = latest.get(name);
    if (!known || order(check) >= order(known)) latest.set(name, check);
  }
  return [...latest.values()];
}

type Verdict =
  | { kind: "passed" | "running" }
  | { kind: "broken"; failed: Context[] }
  | { kind: "untested"; reason: string; again: CheckRun[] };

const isRun = (check: Context): check is CheckRun =>
  check.__typename === "CheckRun";

// GitHub adds a job only once the ones before it ended.
const goesOn = (checks: Context[]) =>
  checks.some(
    (c) => isRun(c) && isJob(c) && c.checkSuite.status !== "COMPLETED",
  );

// CI chose to test nothing, so the commit before it still decides.
const isSkipped = (checks: Context[]) =>
  checks.length > 0 &&
  checks.every((check) => outcomeOf(check) === "ignored") &&
  !goesOn(checks);

// What the checks say about one commit. Undefined when they say nothing.
export function judge(
  checks: Context[],
  // When it came into the branch.
  at: number,
  now: number,
  // Only the latest commit needs a result. A newer one took the place of the others.
  isLatest: boolean,
  // Whether the branch has a CI at all.
  hasCI: boolean,
): Verdict | undefined {
  const having = (outcome: Outcome) =>
    checks.filter((check) => outcomeOf(check) === outcome);
  const untested = (reason: string, since = at): Verdict =>
    now - since < startsWithin
      ? { kind: "running" }
      : {
          ...{ kind: "untested", reason },
          again: [...having("unstarted"), ...having("cancelled")].filter(isRun),
        };
  const failed = having("failed");
  if (failed.length) return { kind: "broken", failed };
  if (having("running").length) return { kind: "running" };
  const waiting = having("waiting");
  if (waiting.length) {
    // A job can wait for the one before it, which took its own time.
    const times = checks
      .filter(isRun)
      .flatMap((c) => [c.checkSuite.createdAt, c.completedAt ?? []].flat());
    return untested(
      waiting.every((c) => isRun(c) && c.status === "WAITING")
        ? "A check waits for an approval on GitHub."
        : "No computer took the checks.",
      Math.max(at, ...times.map((t) => Date.parse(t))),
    );
  }
  const [unstarted] = having("unstarted").filter(isRun);
  if (unstarted)
    return untested(
      clean(unstarted.annotations?.nodes[0]?.message ?? "", 300) ||
        "GitHub did not start the checks.",
    );
  if (having("cancelled").length)
    return isLatest ? untested("The checks were cancelled.") : undefined;
  if (goesOn(checks)) return { kind: "running" };
  if (having("passed").length) return { kind: "passed" };
  if (!isLatest) return;
  if (checks.length) return { kind: "passed" };
  return hasCI ? untested("No check started.") : undefined;
}

// The health, and the runs of GitHub Actions to start again.
export type Reading = { health: Health; runs: number[] };

export const checksOf = (found: Rollup = null) =>
  latestOf(found?.contexts.nodes ?? []);

const passes = (found?: Rollup) =>
  judge(checksOf(found), 0, 0, false, true)?.kind === "passed";

// `rollups` has the commits down to the last one that passed, which nothing older can
// change. Only reads its arguments. Undefined for a repository without a commit.
function toHealth(
  repository: string,
  history: History,
  rollups: Map<string, Rollup>,
  now: number,
): Reading | undefined {
  const { viewer, repository: about } = history.data;
  const branch = about.defaultBranchRef?.name;
  const all = mainline(commitsOf(history));
  if (!branch || !all.length) return;
  for (const found of rollups.values())
    // Those that are missing here can have failed.
    if (
      found &&
      found.state !== "SUCCESS" &&
      found.contexts.totalCount > found.contexts.nodes.length
    )
      throw Error("Incomplete checks");
  const lists = all.map((c) => checksOf(rollups.get(c.oid)));
  const hasCI = lists.some((list) => list.length > 0);
  const tested = Math.max(
    lists.findIndex((list) => !isSkipped(list)),
    0,
  );
  const commits = all.slice(tested);
  const [latest] = commits;
  const site = `https://github.com/${repository}`;
  const changeOf = (commit: Commit) => {
    // A pull request can also hold it on its way to another branch.
    const pr = commit.associatedPullRequests.nodes.find(
      (p) => p.mergedAt && p.baseRefName === branch,
    );
    return {
      commit: commit.oid,
      at: pr?.mergedAt ?? commit.committedDate,
      title: clean(pr?.title ?? commit.messageHeadline, 300),
      number: pr?.number,
      url: pr?.url ?? `${site}/commit/${commit.oid}`,
      mine: wrote(
        (pr ? pr.mergedBy : commit.author?.user)?.login,
        viewer.login,
      ),
    };
  };
  const verdicts = commits.map((commit, i) =>
    judge(
      lists[tested + i],
      Date.parse(changeOf(commit).at),
      now,
      commit === latest,
      hasCI,
    ),
  );
  const passed = verdicts.findIndex((v, i) => i > 0 && v?.kind === "passed");
  const end = passed < 0 ? commits.length : passed;
  const oldest = (...kinds: Verdict["kind"][]) => {
    const change = changeOf(
      commits[
        verdicts.slice(0, end).findLastIndex((v) => v && kinds.includes(v.kind))
      ],
    );
    // GitHub has older commits than the list, and one of them can be the first.
    return passed < 0 && commits.at(-1)!.parents.nodes.length
      ? { ...change, mine: undefined, orEarlier: true as const }
      : change;
  };
  const [verdict, ...older] = verdicts;
  let state: HealthState;
  let runs: number[] = [];
  switch (verdict?.kind) {
    case undefined:
      state = { kind: "none" };
      break;
    case "passed":
      state = { kind: "passed" };
      break;
    case "running": {
      const last = older.find((v) => v && v.kind !== "running");
      state = {
        kind: "running",
        ...(last && last.kind !== "passed" && { red: true }),
      };
      break;
    }
    case "broken":
      state = {
        kind: "broken",
        since: oldest("broken"),
        green: commits[passed]?.oid,
        checks: verdict.failed.map((check) => {
          const [name, url] = isRun(check)
            ? [check.name, check.url]
            : [check.context, check.targetUrl];
          return {
            name: clean(name, 100),
            url: url?.startsWith("https://github.com/") ? url : undefined,
          };
        }),
      };
      break;
    case "untested": {
      const { again, reason } = verdict;
      runs = !canWrite.includes(about.viewerPermission ?? "")
        ? []
        : again.flatMap(({ checkSuite: { createdAt, status, workflowRun } }) =>
            workflowRun &&
            status === "COMPLETED" &&
            now - Date.parse(createdAt) < rerunnable
              ? workflowRun.databaseId
              : [],
          );
      state = {
        ...{ kind: "untested", since: oldest("broken", "untested"), reason },
        ...(runs.length && { rerun: true }),
      };
    }
  }
  return {
    health: {
      ...{ repository, branch: clean(branch, 100), commit: latest.oid },
      url: `${site}/commit/${latest.oid}/checks`,
      readAt: new Date(now).toISOString(),
      state,
    },
    runs: [...new Set(runs)],
  };
}

// Its checks ended. Another attempt gives another state to the commit.
const isOver = (found: Rollup) =>
  !!found &&
  found.contexts.nodes.every((check) =>
    isRun(check)
      ? check.status === "COMPLETED" && check.checkSuite.status === "COMPLETED"
      : !["EXPECTED", "PENDING"].includes(check.state),
  );

// `over` keeps the older commits whose checks ended, so that a branch that stays red does
// not cost all of them again.
export async function readHealth(
  read: Read,
  repository: string,
  over = new Map<string, Rollup>(),
): Promise<Reading | undefined> {
  if (!isRepository(repository)) throw Error("Invalid GitHub repository");
  const ask = async (commits: number) =>
    historyAnswer.parse(
      await graphql(read, repository, historyQuery(commits), "Health"),
    );
  const latestOnly = await ask(1);
  // The long list is slow, and a branch that passed does not need it.
  const history = passes(
    latestOnly.data.repository.defaultBranchRef?.target.statusCheckRollup,
  )
    ? latestOnly
    : await ask(100);
  const [latest, ...older] = mainline(commitsOf(history));
  const rollups = new Map<string, Rollup>();
  const target = history.data.repository.defaultBranchRef?.target;
  if (latest && target) rollups.set(latest.oid, target.statusCheckRollup);
  const keyOf = ({ oid, statusCheckRollup }: Commit) =>
    oid + statusCheckRollup?.state;
  const checked = older.filter((c) => c.statusCheckRollup);
  let passed = passes(target?.statusCheckRollup);
  for (let i = 0; !passed && i < checked.length;) {
    const batch = checked.slice(i, i + (i ? batches.next : batches.first));
    const unread = batch.filter((c) => !over.has(keyOf(c))).map((c) => c.oid);
    const answer = unread.length
      ? checksAnswer.parse(
          await graphql(read, repository, checksQuery(unread), "Health"),
        ).data.repository
      : {};
    for (const commit of batch) {
      const { oid } = commit;
      const found =
        over.get(keyOf(commit)) ?? answer["c" + oid]?.statusCheckRollup ?? null;
      rollups.set(oid, found);
      if (isOver(found)) over.set(keyOf(commit), found);
    }
    passed = batch.some((c) => passes(rollups.get(c.oid)));
    i += batch.length;
  }
  const used = new Set(checked.filter((c) => rollups.has(c.oid)).map(keyOf));
  for (const key of over.keys()) if (!used.has(key)) over.delete(key);
  return toHealth(repository, history, rollups, Date.now());
}

// Keeps them for each repository.
export function healthReader(read: Read) {
  const over = new Map<string, Map<string, Rollup>>();
  return (repository: string) => {
    const known = over.get(repository) ?? new Map<string, Rollup>();
    over.set(repository, known);
    return readHealth(read, repository, known);
  };
}

const nothing = " Ducky started nothing.";

export function createHealth(
  read: Read,
  load: (repository: string) => Promise<Reading | undefined>,
  // How long a page can show the last one, in seconds.
  rest?: (
    repository: string,
    reading: Reading | undefined,
    readAt: number,
  ) => number,
) {
  const known = byKey(load, 120, undefined, undefined, rest);
  // When Ducky asked GitHub to run the checks of a commit again. GitHub needs some time
  // to show it.
  const asked = new Map<string, number>();
  // The same for each run, because GitHub can refuse only some of them.
  const started = new Map<number, number>();
  const isRecent = (time = -Infinity) => Date.now() - time < startsWithin;
  const wasAsked = (repository: string, commit: string) =>
    isRecent(asked.get(repository.toLowerCase() + commit));
  // "fresh" is for a decision that must not rest on an old answer.
  function reading(repository: string, late?: Late | "fresh") {
    if (late !== "fresh") return known(repository, late);
    known.forget(repository);
    return known(repository);
  }
  return {
    outdateHealth: (repository: string) => {
      const name = repository.toLowerCase();
      known.outdate((key) => key.toLowerCase() === name);
    },
    // For what the default branch shows, when GitHub says that it changed.
    refreshHealth: (repository: string) => {
      if (known.readAt(repository)) known(repository, quietly).catch(() => {});
    },
    // Undefined for a repository without a commit. With `late`, the last answer can
    // stand for the one that is missing.
    async readHealth(
      repository: string,
      late?: Late | "fresh",
    ): Promise<Health | undefined> {
      const health = (await reading(repository, late))?.health;
      return health?.state.kind === "untested" &&
        wasAsked(repository, health.commit)
        ? { ...health, state: { kind: "running", red: true } }
        : health;
    },
    // With the merge and `closings.ts`, all that Ducky writes to GitHub. The owner confirmed it for the
    // commit that the page showed. Once GitHub took it, the same request does nothing.
    async rerunChecks(repository: string, commit: string) {
      if (wasAsked(repository, commit)) return;
      const failed = (error: unknown) =>
        new Refusal(502, explain("GitHub", error) + nothing);
      const { health, runs } =
        (await reading(repository, "fresh").catch((error: unknown) => {
          throw failed(error);
        })) ?? {};
      if (health?.commit !== commit || !runs?.length)
        throw new Refusal(
          409,
          "The checks changed since you opened this." + nothing,
        );
      const left = runs.filter((run) => !isRecent(started.get(run)));
      const answers = await Promise.allSettled(
        left.map(async (run) => {
          await read("gh", [
            ...["api", "--method", "POST"],
            `repos/${repository}/actions/runs/${run}/rerun`,
          ]);
          started.set(run, Date.now());
        }),
      );
      known.forget(repository);
      const refused = answers.filter((a) => a.status === "rejected");
      if (refused.length)
        throw new Refusal(
          502,
          (refused.length < runs.length
            ? `GitHub did not confirm ${refused.length} of the ${runs.length} runs. The others run again.`
            : "GitHub did not confirm it.") +
            " Check the runs on GitHub before you try again. " +
            explain("GitHub", refused[0].reason),
        );
      asked.set(repository.toLowerCase() + commit, Date.now());
    },
  };
}

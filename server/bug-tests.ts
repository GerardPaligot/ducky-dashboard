// The test of a reviewer on known bugs. Each version of it reviews the same old commits, a
// separate agent compares the findings without knowing who wrote them, and Ducky counts.
import { pullAt } from "../shared/links.ts";
import {
  noMatcher,
  casesOf,
  isUsable,
  jobsOf,
  knownBugs,
  resultOf,
  sameVersion,
  testUseOf,
  unusable,
  versionOf,
  type FoundBug,
  type Reading,
} from "../shared/bug-tests.ts";
import { botsOf } from "../shared/bots.ts";
import { learnerOf } from "../shared/lessons.ts";
import { findingDays } from "../shared/local.ts";
import { median } from "../shared/results.ts";
import {
  fewestBugs,
  type BugTest,
  type BugTestRequest,
  type ShownBugTest,
  type ShownBugTests,
  type TestCase,
  type TestJob,
  type Version,
} from "../shared/schema/bug-tests.ts";
import { type Cost } from "../shared/schema/costs.ts";
import { promptLimit } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { pausedReason } from "../shared/services.ts";
import { hasCode } from "../shared/tasks.ts";
import { type CompareKey, type ReviewKey } from "./access.ts";
import {
  reviewPrompt,
  startAgent,
  type Start,
  type StartParts,
} from "./bug-tests-start.ts";
import { clearWorktree } from "./bug-tests-worktrees.ts";
import { type createCosts } from "./costs.ts";
import { hashOf } from "./leads.ts";
import { findLinked } from "./linked.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type createResults } from "./results.ts";
import { errorIn, ok, refuse, type Answer } from "./route.ts";
import { type Held } from "./slots.ts";
import { atMost } from "./sources/cache.ts";
import { isAtWork } from "./turns.ts";
import { type createWorkflows } from "./workflows.ts";
import { alone } from "./worktrees.ts";
import { rootAt, runsOn } from "./located.ts";

const day = 86_400_000;

const now = () => new Date().toISOString();

// How long an answer of Git about an old commit counts.
const rememberedFor = 60 * 60_000;

// The same without a good answer, because the network can be the reason.
const failedFor = 60_000;

const gone = () =>
  refuse(404, "This test is not there any more. Refresh the page.");

export function createBugTests(
  parts: StartParts & {
    turnOf: ReturnType<typeof createWorkflows>["turnOf"];
    costEngine: ReturnType<typeof createCosts>;
    resultEngine: ReturnType<typeof createResults>;
  },
) {
  const { costEngine, directory, resultEngine, services, stores, turnOf } =
    parts;
  const { bots, bugTests, checks, local, projects, results, workflows } =
    stores;

  // What Git said about each commit. A start asks for many of them, and so does the page.
  const said = new Map<string, { until: number; answer: Promise<unknown> }>();
  function remembered<T>(key: string, ask: () => Promise<T>): Promise<T> {
    const before = said.get(key);
    if (before && Date.now() < before.until) return before.answer as Promise<T>;
    const answer = ask();
    const kept = { until: Date.now() + rememberedFor, answer };
    said.set(key, kept);
    void answer.then((value) => {
      if (!value) kept.until = Date.now() + failedFor;
    });
    return answer;
  }

  const fetchCommit = atMost(2, async (root: string, commit: string) => {
    const { git } = services;
    // The shared folder as the store puts it in this repository.
    await git.fetchCommit(await git.sharedFolder(root), root, commit);
  });

  const canRead = (root: string, commit: string) =>
    remembered(`${root} ${commit}`, async () => {
      const isThere = () =>
        services.git.commitAt(root, commit).then(
          () => true,
          () => false,
        );
      if (await isThere()) return true;
      return fetchCommit(root, commit).then(isThere, () => false);
    });

  // Where the change of this review starts. Never from the default branch of today: after a
  // merge commit it has the reviewed commit, so the change would be empty.
  function startOf(
    project: DuckyProject,
    pull: number,
    { commit, runId, start }: Reading,
  ): Promise<string | undefined> {
    if (start) return Promise.resolve(start);
    const { repository } = project;
    const root = rootAt(projects, project);
    const own = runId ? workflows.run(runId)?.local : undefined;
    if (own?.commit === commit && own.start) return Promise.resolve(own.start);
    const base = results.pull(pullAt(repository, pull).toLowerCase())?.base;
    if (!base) return Promise.resolve(undefined);
    return remembered(`${root} ${base} ${commit}`, async () => {
      const found = await services.git
        .mergeBase(root, base, commit)
        .catch(() => undefined);
      return found && found !== commit ? found : undefined;
    });
  }

  const projectsAt = (sourceId: string) =>
    projects.all().filter((p) => p.sourceId === sourceId);

  const testsAt = (sourceId: string) =>
    projectsAt(sourceId).flatMap((p) => bugTests.of(p.id));

  // Every known bug of a project, with the commits that a test can read.
  async function readBugs(project: DuckyProject) {
    const { repository, sourceId } = project;
    const root = rootAt(projects, project);
    const found = await resultEngine.show(project);
    const urls = new Map(found.findings.map((f) => [f.id, f.url]));
    const bugs = knownBugs({
      results: found,
      launches: projectsAt(sourceId).flatMap((p) => projects.assignments(p.id)),
      local: local.withText().flatMap((id) => local.findings(id)),
      tests: testsAt(sourceId),
      takenOut: bugTests.takenOut(sourceId),
    });
    const read = await Promise.all(
      bugs.map(async (bug): Promise<FoundBug> => {
        const url = urls.get(bug.findings[0]) ?? pullAt(repository, bug.pull);
        if (bug.reason) return { ...bug, url };
        let reason = unusable.commit;
        const readings: Reading[] = [];
        for (const reading of bug.readings) {
          if (!(await canRead(root, reading.commit))) continue;
          const start = await startOf(project, bug.pull, reading);
          if (start) readings.push({ ...reading, start });
          else reason = unusable.start;
        }
        return {
          ...{ ...bug, url, readings },
          reason: readings.length ? undefined : reason,
        };
      }),
    );
    return { bugs: read, steps: found.steps, urls };
  }

  const costsAt = (sourceId: string) =>
    costEngine.ofLaunches(projectsAt(sourceId).map((p) => p.id));

  const botAt = (sourceId: string, id: string) =>
    botsOf(bots.list(), sourceId).find((b) => b.id === id);

  function showTest(
    test: BugTest,
    project: DuckyProject,
    costs: Map<string, { cost?: Cost }>,
    urls: Map<string, string>,
  ): ShownBugTest {
    const { cases, createdAt, dropped, id, state, versions } = test;
    const result = resultOf(
      test,
      botAt(project.sourceId, test.botId),
      (launch) => costs.get(launch)?.cost,
    );
    return {
      ...{ id, createdAt, versions, state, dropped, pulls: cases.length },
      compared: cases.filter((c) => c.rows || c.leftOut).length,
      working: jobsOf(test).filter((j) => j.state === "working").length,
      result: {
        ...result,
        versions: result.versions.map((version) => ({
          ...version,
          only: version.only.map((bug) => ({
            ...bug,
            url:
              bug.findings.flatMap((f) => urls.get(f) ?? []).at(0) ??
              pullAt(project.repository, bug.pull),
          })),
        })),
      },
    };
  }

  async function show(projectId: string, botId: string): Promise<Answer> {
    const project = projects.list().find((p) => p.id === projectId);
    if (!project || !hasCode(project))
      return refuse(404, "This project is not in Ducky any more.");
    const { sourceId } = project;
    const bot = botAt(sourceId, botId);
    const use = bot && testUseOf(bot);
    if (!use) return refuse(404, "This bot has no test on known bugs.");
    const { bugs, steps, urls } = await readBugs(project);
    const costs = await costsAt(sourceId);
    const tests = testsAt(sourceId);
    const amountsOf = (ids: string[]) =>
      ids.flatMap((id) => costs.get(id)?.cost?.amount ?? []);
    const shown: ShownBugTests = {
      bugs: bugs.map(
        ({ findings, foundBy, pull, readings, reason, takenOut, url }) => ({
          ...{ pull, url, findings, foundBy, takenOut, reason },
          usable: readings.length > 0,
        }),
      ),
      missing: Math.max(0, fewestBugs - bugs.filter(isUsable).length),
      tests: tests
        .filter((t) => t.botId === botId)
        .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1))
        .map((test) => showTest(test, project, costs, urls)),
      price: {
        review: median(
          amountsOf([
            ...steps.filter((s) => s.use === use).map((s) => s.id),
            ...tests
              .filter((t) => t.use === use)
              .flatMap((t) =>
                t.cases.flatMap((c) => c.reviews.map((r) => r.id)),
              ),
          ]),
        ),
        comparison: median(
          amountsOf(tests.flatMap((t) => t.cases.map((c) => c.comparison.id))),
        ),
      },
    };
    return ok(shown);
  }

  const newJob = (): TestJob => ({
    ...{ id: crypto.randomUUID(), state: "waiting" },
  });

  async function start(
    request: Extract<BugTestRequest, { type: "start" }>,
  ): Promise<Answer> {
    const { botId, change, projectId, pulls, requestId } = request;
    // A second click, or a retry after a lost answer.
    if (bugTests.get(requestId)) return ok();
    const project = projects.list().find((p) => p.id === projectId);
    if (!project)
      return refuse(
        404,
        "This project is not in Ducky any more. Refresh the page.",
      );
    const { sourceId } = project;
    const bot = botAt(sourceId, botId);
    if (!bot)
      return refuse(404, "This bot is not there any more. Refresh the page.");
    const use = testUseOf(bot);
    if (!use)
      return refuse(
        409,
        "Only a bot that reviews code without starting the product can be tested on known bugs.",
      );
    if (!hasCode(project))
      return refuse(409, "This project has no code service, so no known bugs.");
    const paused = pausedReason(project, "code");
    if (paused) return refuse(409, paused);
    const isRunning = () =>
      testsAt(sourceId).some((t) => t.state.kind === "running");
    const already = () =>
      refuse(
        409,
        "A test already runs in this project. Wait for its end, or stop it.",
      );
    if (isRunning()) return already();
    const { bugs } = await readBugs(project);
    const usable = bugs.filter(isUsable);
    if (usable.length < fewestBugs)
      return refuse(
        409,
        `A test needs ${fewestBugs} known bugs, and ${fewestBugs - usable.length} ${usable.length === fewestBugs - 1 ? "is" : "are"} missing.`,
      );
    if (!learnerOf(bots.list(), sourceId)) return refuse(409, noMatcher);
    const own = versionOf(bot);
    if (change && sameVersion(own, change))
      return refuse(
        409,
        "The change is the bot as it is now. Change it first.",
      );
    const versions: Version[] = change ? [own, change] : [own];
    const cases = casesOf(usable, pulls);
    for (const version of versions) {
      const prompt = reviewPrompt({ botId, use }, version, project, {
        ...{ id: requestId, commit: cases[0].commit },
      });
      const excess = prompt.length - promptLimit.project;
      if (excess > 0)
        return refuse(
          409,
          `The instructions are ${excess} characters too long for the prompt of this review. Shorten them, then try again.`,
        );
    }
    const createdAt = now();
    bugTests.add({
      ...{ id: requestId, projectId, botId, use, createdAt, versions },
      cases: cases.map((one) => ({
        ...one,
        reviews: versions.map(newJob),
        comparison: newJob(),
      })),
      state: { kind: "running", queue: { since: createdAt } },
    });
    return ok();
  }

  async function stop(id: string): Promise<Answer> {
    if (!bugTests.get(id)) return gone();
    // First, so that no key of it opens anything from now on.
    const stopped = bugTests.change(id, (test) =>
      test.state.kind === "running"
        ? {
            ...test,
            state: { kind: "stopped", at: now(), reason: "You stopped it." },
          }
        : undefined,
    );
    if (!stopped) return ok();
    const jobs = jobsOf(stopped).filter((j) => j.state === "working");
    const catalog = await directory().catch(() => undefined);
    // One that its tool cannot stop goes on until it ends, and nobody takes its answer.
    await Promise.all(
      jobs.map(async (job) => {
        const launch = projects.assignment(job.id);
        const agent =
          launch?.agentId &&
          catalog?.agents.find((a) => a.id === launch.agentId);
        const tool = services.orchestrators.find(
          (o) => o.id === launch?.orchestrator,
        );
        if (agent) await tool?.stop?.(agent).catch(() => {});
      }),
    );
    return ok();
  }

  function mark({
    id,
    label,
    pull,
    real,
  }: Extract<BugTestRequest, { type: "mark" }>): Answer {
    const changed = bugTests.change(id, (test) => {
      const one = test.cases.find((c) => c.pull === pull);
      const isOther = one?.rows?.some(
        (r) => !r.bug && r.labels.includes(label),
      );
      const found = one?.reviews
        .flatMap((r) => r.found ?? [])
        .find((f) => f.label === label);
      if (!isOther || !found?.text) return;
      const marked = real || undefined;
      return {
        ...test,
        cases: test.cases.map((c) =>
          c !== one
            ? c
            : {
                ...c,
                reviews: c.reviews.map((r) => ({
                  ...r,
                  found: r.found?.map((f) =>
                    f === found ? { ...f, marked } : f,
                  ),
                })),
              },
        ),
      };
    });
    return changed
      ? ok()
      : refuse(409, "Ducky does not have this finding any more.");
  }

  function handle(request: BugTestRequest): Promise<Answer> | Answer {
    switch (request.type) {
      case "start": {
        const project = projects.list().find((p) => p.id === request.projectId);
        // Two clicks at once start one test.
        return alone("bug test " + project?.sourceId, () => start(request));
      }
      case "stop":
        return stop(request.id);
      case "drop":
        return bugTests.change(request.id, (test) =>
          test.state.kind === "running"
            ? undefined
            : { ...test, dropped: true },
        )
          ? ok()
          : gone();
      case "mark":
        return mark(request);
      case "bug": {
        const { findings, out, pull, projectId } = request;
        const project = projects.list().find((p) => p.id === projectId);
        if (!project)
          return refuse(
            404,
            "This project is not in Ducky any more. Refresh the page.",
          );
        bugTests[out ? "takeOut" : "putBack"](project.sourceId, pull, findings);
        return ok();
      }
    }
  }

  // Changes one job, unless something else did meanwhile.
  const changeJob = (
    testId: string,
    id: string,
    from: TestJob["state"][],
    to: Partial<TestJob>,
  ) =>
    bugTests.change(testId, (test) => {
      const update = <T extends TestJob>(job: T): T =>
        job.id === id && from.includes(job.state) ? { ...job, ...to } : job;
      if (!jobsOf(test).some((j) => update(j) !== j)) return;
      return {
        ...test,
        cases: test.cases.map((one) => ({
          ...one,
          reviews: one.reviews.map(update),
          comparison: update(one.comparison),
        })),
      };
    });

  // Follows the agents of a test, also of one that was stopped.
  async function follow(test: BugTest, catalog: Catalog) {
    for (const { id, state } of jobsOf(test)) {
      if (state !== "working") continue;
      const fail = (reason: string) =>
        // An answer that came meanwhile wins.
        changeJob(test.id, id, ["working"], {
          ...{ state: "failed", endedAt: now(), reason },
        });
      const found = await turnOf(projects.assignment(id), catalog);
      if (found.kind === "none") {
        // The start was interrupted, and nothing started.
        if (test.state.kind === "running")
          changeJob(test.id, id, ["working"], {
            ...{ state: "waiting", startedAt: undefined },
          });
        else fail("The test was stopped.");
      } else if (
        found.kind === "lost" &&
        (found.gone || !found.hidden || found.hidden.kind === "missing")
      )
        fail(found.reason);
      else if (
        (found.kind === "done" || found.kind === "unsure") &&
        found.rested
      )
        fail("The agent ended without an answer that Ducky can read.");
    }
  }

  const isOver = (one: TestCase) => !!one.rows || !!one.leftOut;

  // What follows from the agents that ended.
  const settle = (id: string) =>
    bugTests.change(id, (test) => {
      if (test.state.kind !== "running") return;
      const cases = test.cases.map((one): TestCase => {
        if (isOver(one)) return one;
        const failed = [...one.reviews, one.comparison].find(
          (job) => job.state === "failed",
        );
        // For each version, or the numbers would not be about the same commits.
        if (failed) return { ...one, leftOut: failed.reason ?? "It failed." };
        const isEmpty = one.reviews.every(
          (r) => r.state === "sent" && !r.found?.length,
        );
        return isEmpty ? { ...one, rows: [] } : one;
      });
      return cases.every(isOver)
        ? { ...test, cases, state: { kind: "done", at: now() } }
        : { ...test, cases };
    });

  // The next agent of a test: a comparison first, because it ends a pull request.
  function nextOf(test: BugTest): Omit<Start, "settings"> | undefined {
    const open = test.cases.filter((one) => !isOver(one));
    const ready = open.find(
      ({ comparison, reviews }) =>
        comparison.state === "waiting" &&
        reviews.every((r) => r.state === "sent"),
    );
    if (ready) return { test, one: ready, job: ready.comparison };
    for (const one of open)
      for (const [i, job] of one.reviews.entries())
        if (job.state === "waiting")
          return { test, one, job, version: test.versions[i] };
  }

  // Starts the next agent of a test. The answer is whether one started.
  async function advance(test: BugTest, catalog: Catalog): Promise<boolean> {
    const { id, projectId, state } = test;
    if (state.kind !== "running") return false;
    const next = nextOf(test);
    const go = (value: Omit<typeof state, "kind">) =>
      bugTests.change(id, (known) =>
        known.state.kind === "running"
          ? { ...known, state: { kind: "running", ...value } }
          : undefined,
      );
    if (!next) {
      // It waits only for its own agents, so it keeps no other work waiting.
      if (state.queue || state.note) go({});
      return false;
    }
    const since = state.queue?.since ?? now();
    const wait = ({ note, ...queue }: Pick<Held, "note"> & Partial<Held>) => {
      go({ note, queue: { since, ...queue } });
      return false;
    };
    const end = (reason: string) => {
      bugTests.change(id, (known) =>
        known.state.kind === "running"
          ? { ...known, state: { kind: "stopped", at: now(), reason } }
          : undefined,
      );
      return false;
    };
    const known = projects.list().find((p) => p.id === projectId);
    const silent =
      known && parts.slots.away(catalog, runsOn(projects, known).computer);
    if (silent) return wait(silent);
    const project = findLinked(projects, catalog, projectId);
    if ("status" in project)
      return project.status === 404
        ? end("This project is not in Ducky any more.")
        : wait({ note: project.body.error });
    const settings =
      next.version?.settings ??
      learnerOf(bots.list(), project.sourceId)?.settings;
    if (!settings) return end(noMatcher);
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release) return wait({ note: "Ducky is restarting for an update." });
    const job = next.job.id;
    try {
      const answer = await startAgent(
        ...([parts, catalog, project, { ...next, settings }] as const),
        // A tool can ask a second time.
        () =>
          bugTests.get(id)?.state.kind === "running" &&
          !!changeJob(id, job, ["waiting", "working"], {
            ...{ state: "working", startedAt: now() },
          }),
      );
      if ("note" in answer) return wait(answer);
      if (answer.status === 200) {
        go({ queue: { since: now() } });
        return true;
      }
      const error = errorIn(answer) ?? "The agent did not start.";
      return answer.status === 502 ? wait({ note: error }) : end(error);
    } catch {
      return wait({ note: "Ducky could not check everything that it needs." });
    } finally {
      release();
      if (!projects.assignment(job))
        changeJob(id, job, ["working"], {
          ...{ state: "waiting", startedAt: undefined },
        });
    }
  }

  // Removes the worktrees of the agents that ended, also after the end of the test.
  async function clear(test: BugTest, catalog: Catalog) {
    const project = projects.all().find((p) => p.id === test.projectId);
    if (!project) return;
    for (const one of test.cases)
      for (const { id, state, worktree } of [...one.reviews, one.comparison]) {
        if (worktree || !["sent", "failed"].includes(state)) continue;
        const launch = projects.assignment(id);
        if (!launch) continue;
        const turn = await turnOf(launch, catalog);
        if (isAtWork(turn) || (turn.kind === "done" && !turn.rested)) continue;
        try {
          // A tool forgets an agent with its worktree, and then nobody can read its cost.
          if (!(await costEngine.readLaunches([id]))) continue;
          const became = await clearWorktree(
            ...([services, stores, catalog, project, id, one.commit] as const),
          );
          if (became)
            changeJob(test.id, id, ["sent", "failed"], { worktree: became });
        } catch {
          // A tool or Git did not answer, so the next check asks again.
        }
      }
  }

  let forgot = 0;

  const tick = () =>
    alone("bug tests", async () => {
      if (Date.now() - forgot >= day) {
        forgot = Date.now();
        bugTests.forgetTexts(
          new Date(Date.now() - findingDays * day).toISOString(),
        );
      }
      const isOpen = (test: BugTest) =>
        test.state.kind === "running" ||
        jobsOf(test).some(
          (j) =>
            j.state === "working" || (j.state !== "waiting" && !j.worktree),
        );
      const open = bugTests.all().filter(isOpen);
      if (!open.length) return;
      const catalog = await directory();
      for (const test of open) {
        await follow(test, catalog);
        settle(test.id);
      }
      const sinceOf = ({ createdAt, state }: BugTest) =>
        (state.kind === "running" && state.queue?.since) || createdAt;
      // One agent at most, so that a test never fills every place at once.
      for (const test of bugTests
        .running()
        .sort((a, b) => (sinceOf(a) < sinceOf(b) ? -1 : 1)))
        if (await advance(test, catalog)) break;
      for (const { id } of open) await clear(bugTests.get(id)!, catalog);
    });

  // The job that has this key, as long as its answer counts.
  function findJob(key: string) {
    const requestId = checks.ownerOf(hashOf(key));
    if (!requestId) return;
    for (const test of bugTests.running())
      for (const { comparison, reviews } of test.cases)
        for (const job of [...reviews, comparison])
          if (job.id === requestId)
            return {
              ...{ testId: test.id, requestId, state: job.state },
              compares: job === comparison,
            };
  }

  return {
    ...{ show, handle, tick },
    // An agent whose answer was lost can send the same one again, so one that was sent keeps
    // its key until the end of the test.
    findReview(key: string): ReviewKey | undefined {
      const found = findJob(key);
      return found && !found.compares && isAnswering(found.state)
        ? { runId: found.testId, requestId: found.requestId, only: "test" }
        : undefined;
    },
    findComparison(key: string): CompareKey | undefined {
      const found = findJob(key);
      return found?.compares && isAnswering(found.state)
        ? { testId: found.testId, requestId: found.requestId }
        : undefined;
    },
  };
}

const isAnswering = (state: TestJob["state"]) =>
  state === "working" || state === "sent";

export type BugTestEngine = ReturnType<typeof createBugTests>;

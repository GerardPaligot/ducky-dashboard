// What each bot brought. `follow` records what no other table keeps, and `show` puts it
// together with the launches and the workflows. It decides nothing about a bot.
import { pullAt, pullsProblem, repositoryOf } from "../shared/links.ts";
import { codeName, codeOf } from "../services/index.ts";
import { chatJobs } from "../shared/chat.ts";
import { timesAsked } from "../shared/final.ts";
import { type Findings, type Thread } from "../shared/findings.ts";
import { launchBranch } from "../shared/launch.ts";
import { agentIdOf, agentOf, hasRested } from "../shared/launches.ts";
import { type Cost } from "../shared/schema/costs.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { findingId, type LocalFinding } from "../shared/schema/local.ts";
import { canPost, type ProfileId } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import {
  judged,
  type Fate,
  type ResultFinding,
  type Results,
  type ResultsRequest,
  type ResultStep,
  type ResultWork,
  type Suspects,
  type Waits,
} from "../shared/schema/results.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Run, type StepId } from "../shared/schema/workflows.ts";
import {
  firstOf,
  isAbout,
  isReview,
  noTurn,
  problemOf,
  regroup,
  toResultCheck,
  type About,
} from "../shared/results.ts";
import { talkJob } from "../shared/talks.ts";
import { testsProduct } from "../shared/testing.ts";
import { type createCosts } from "./costs.ts";
import { stampOf } from "./findings.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { inBatches, quietly } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";
import { landingOf, writersOf } from "./suspects.ts";
import { type Judgment, type SavedFinding } from "./storage/results.ts";
import { type Move } from "./storage/workflows.ts";

// Conversations are no step of the work.
const noWork: ProfileId[] = [...chatJobs, talkJob];

// The code service is asked again after a failure, each time later.
const retryAfter = 10 * 60_000;

const day = 24 * 60 * 60_000;

// A review can still show on the code service this long after its agent ended.
const showsWithin = 2 * 60_000;

const urlOf = (repository: string, number: number) =>
  pullAt(repository, number).toLowerCase();

// Where to read a finding. One of Ducky has no place on the code service but its pull
// request.
const pullsOf = (url: string) => codeOf(repositoryOf(url)).pull;

const linkTo = (
  url: string,
  { id, review }: Pick<SavedFinding, "id" | "review">,
) =>
  review
    ? pullsOf(url).review(url, review)
    : findingId.safeParse(id).success
      ? url
      : pullsOf(url).comment(url, id);

const timesOf = (...dates: (string | null | undefined)[]) =>
  dates.flatMap((date) => (date ? [Date.parse(date)] : []));

const iso = (time: number) => new Date(time).toISOString();

const none = (): Waits => ({ place: 0, ci: 0, you: 0 });

export const fateOf = ({ answered, fix, resolved }: Thread): Fate =>
  fix ? "fixed" : answered ? "refused" : resolved ? "closed" : "open";

// The same for a finding of a review in Ducky.
export const fateIn = ({ answer }: Pick<LocalFinding, "answer">): Fate =>
  answer?.kind ?? "open";

const toSaved = (finding: LocalFinding): SavedFinding => ({
  ...{ id: finding.id, at: finding.at, launch: finding.reviewer },
  fate: fateIn(finding),
  commit: finding.answer?.kind === "fixed" ? finding.answer.commit : undefined,
});

// What Ducky keeps of the findings that the code service has now.
function toSave({ texts = [], threads }: Findings) {
  const threaded = threads.flatMap((thread): SavedFinding[] => {
    const { at, fix, id, launch } = thread;
    if (!at) return [];
    return [{ id: String(id), at, launch, fate: fateOf(thread), commit: fix }];
  });
  return [
    ...threaded,
    ...texts.map((text): SavedFinding => ({ ...text, fate: "unknown" })),
  ];
}

// The importance and the group of each finding. What the owner chose wins, and the
// importance is the one of the problem.
function settledOf(judgments: Judgment[]) {
  // What the check says is the same as a finding that the owner moved goes with it.
  const moved = new Map<string, string>();
  const pairs = [...Map.groupBy(judgments, (j) => j.id)].map(([id, own]) => ({
    id,
    check: own.find((j) => j.by === "check"),
    you: own.find((j) => j.by === "you"),
  }));
  for (const { check, you } of pairs)
    if (check?.problem && you?.problem && !moved.has(check.problem))
      moved.set(check.problem, you.problem);
  const rows = pairs.map(({ id, check, you }) => ({
    ...{ id, you, importance: you?.importance ?? check?.importance },
    // Its own bot is the one that judged the problem.
    byItself: check?.importance === null,
    problem:
      you?.problem ??
      (check?.problem && (moved.get(check.problem) ?? check.problem)),
  }));
  return new Map(
    [...Map.groupBy(rows, (r) => r.problem ?? "alone " + r.id)].flatMap(
      ([, group]) => {
        const chosen = group
          .flatMap(({ you }) => (you?.importance ? [you] : []))
          .sort((a, b) => (a.at < b.at ? -1 : 1))
          .at(-1)?.importance;
        const importance =
          chosen ?? group.find((r) => r.importance)?.importance;
        return group.map((r) => [
          r.id,
          {
            // A later check can put together what the owner judged apart.
            importance:
              r.you?.importance ??
              (r.byItself ? undefined : importance) ??
              undefined,
            byItself: r.byItself,
            problem: r.problem ?? undefined,
            byYou: !!chosen || !!r.you?.problem,
          },
        ]);
      },
    ),
  );
}

type Hold = { kind: keyof Waits; from: number; to: number };

// What held a workflow back between two moments.
const holdsIn = (moves: Move[], from: number, to: number) =>
  moves.flatMap(({ at, kind }, i): Hold[] => {
    if (kind === "none" || kind === "over") return [];
    const next = moves.at(i + 1);
    const end = Math.min(to, next ? Date.parse(next.at) : Infinity);
    return [{ kind, from: Math.max(from, Date.parse(at)), to: end }];
  });

// How long each thing did. Two questions at the same time are one wait.
function lengthOf(holds: Hold[]): Waits {
  const waited = none();
  const until = none();
  for (const { from, kind, to } of holds.sort((a, b) => a.from - b.from)) {
    waited[kind] += Math.max(0, to - Math.max(from, until[kind]));
    until[kind] = Math.max(until[kind], to);
  }
  return waited;
}

export function createResults(
  services: Pick<Services, "git" | "orchestrators" | "readFindings">,
  {
    local,
    projects,
    results,
    workflows,
  }: Pick<Stores, "local" | "projects" | "results" | "workflows">,
  costEngine: Pick<ReturnType<typeof createCosts>, "ofLaunches">,
) {
  let closed = false;
  let looking: Promise<void> | undefined;
  // The open pull requests, by their address.
  let listed = new Map<string, PR>();
  // When something that can fail was read, and how many times.
  const tried = new Map<string, { at: number; times: number }>();

  // Whether it is too early to read it again. Otherwise, this is another time.
  function isLater(key: string) {
    const { at, times } = tried.get(key) ?? { at: 0, times: 0 };
    const pause = times && Math.min(day, retryAfter * 2 ** times);
    if (Date.now() - at < pause) return true;
    tried.set(key, { at: Date.now(), times: times + 1 });
    return false;
  }

  // The findings of each pull request that was reviewed in Ducky, by its address. Another
  // project with the same repository has its own runs, and a finding has one run.
  const inDucky = () => {
    const found = new Map<string, SavedFinding[]>();
    for (const { id, pull } of workflows.inDucky())
      if (pull) {
        const url = pull.url.toLowerCase();
        found.set(url, [
          ...(found.get(url) ?? []),
          ...local.findings(id).map(toSaved),
        ]);
      }
    return found;
  };

  const findingsOf = (url: string) => [
    ...results.findings(url),
    ...workflows
      .inDucky(url)
      .flatMap(({ id }) => local.findings(id).map(toSaved)),
  ];

  // The launches of these projects since Ducky records. A conversation is no step.
  const launchesOf = (found: Pick<DuckyProject, "id">[]) =>
    recentIn(found.flatMap((p) => projects.assignments(p.id)));
  const recentIn = (all: Assignment[]) =>
    all.filter(
      (a) => a.createdAt >= results.since && !noWork.includes(a.profile),
    );

  // `root` is a checkout of its repository.
  async function see(
    url: string,
    root: string,
    found: Findings,
    stamp = results.pull(url)?.stamp ?? "",
  ) {
    const { base, state = "OPEN", ...pull } = found.pull ?? {};
    const known = results.findings(url);
    const findings = toSave(found).filter((f) => f.at >= results.since);
    // The agents of this Mac made these commits, so Git has their size here. What was read
    // stays, because a rebase can take the commit away.
    const sizes = new Map<string, { id: string; lines?: number }>();
    for (const { commit } of findings) {
      if (!commit || sizes.has(commit)) continue;
      const read = known.find(
        (f) => f.lines !== undefined && f.commit?.startsWith(commit),
      );
      sizes.set(
        commit,
        read
          ? { id: read.commit!, lines: read.lines }
          : await services.git
              .sizeOf(root, commit)
              .catch(() => ({ id: commit })),
      );
    }
    if (closed) return;
    results.savePull(
      url,
      {
        ...{ ...pull, base, stamp },
        state: state.toLowerCase() as Lowercase<typeof state>,
      },
      findings.map((f) => {
        const size = f.commit && sizes.get(f.commit);
        return size ? { ...f, commit: size.id, lines: size.lines } : f;
      }),
    );
  }

  // The agents that wait for an answer now.
  function noteQuestions(launches: Assignment[], data: Snapshot) {
    const latest = new Map<string, Assignment>();
    for (const launch of launches) {
      const id = agentIdOf(launch);
      const other = id && latest.get(id);
      if (id && (!other || other.createdAt < launch.createdAt))
        latest.set(id, launch);
    }
    const open = new Set(
      results.questions().flatMap((q) => (q.until ? [] : [q.requestId])),
    );
    const now = Date.now();
    for (const [id, { orchestrator, requestId }] of latest) {
      const agent = data.agents.find((a) => a.id === id);
      if (agent?.status === "waiting") {
        if (!open.has(requestId)) results.ask(requestId, agent.updatedAt);
      } else if (open.has(requestId) && !(!agent && data.errors[orchestrator]))
        results.answered(
          requestId,
          iso(
            agent && agent.status !== "running"
              ? Math.min(now, Date.parse(agent.updatedAt))
              : now,
          ),
        );
    }
  }

  // The launches whose agent ended, before it does other work.
  async function noteEnds(launches: Assignment[], data: Snapshot) {
    const ends = results.ends();
    const work = { agents: data.agents, errors: data.errors };
    await inBatches(launches, async (launch) => {
      const { createdAt, existingAgentId, orchestrator, requestId } = launch;
      const saved = ends.get(requestId);
      if (saved?.outcome === "finished" || launch.status === "failed") return;
      const agent = agentOf(launch, work);
      if (
        !agent ||
        data.errors[orchestrator] ||
        ["running", "waiting"].includes(agent.status) ||
        (existingAgentId && agent.updatedAt === launch.previousUpdate) ||
        launches.some(
          (a) => a.existingAgentId === agent.id && a.createdAt > createdAt,
        )
      )
        return;
      const end = Math.max(Date.parse(createdAt), Date.parse(agent.updatedAt));
      // One that failed or was stopped can go on.
      if (!hasRested(end) || (saved && end <= Date.parse(saved.at))) return;
      if (isLater(requestId)) return;
      const outcome =
        agent.status === "failed"
          ? "failed"
          : await services.orchestrators
              .find((o) => o.id === orchestrator)
              ?.completed(agent.id)
              .then(
                (yes) => (yes ? ("finished" as const) : ("stopped" as const)),
                () => "unread" as const,
              );
      if (outcome === "unread") return;
      tried.delete(requestId);
      if (!closed) results.saveEnd(requestId, iso(end), outcome ?? "unsure");
    });
  }

  // Reads each pull request that changed, once. Nothing here asks for one that did not.
  async function notePulls(launches: Assignment[], data: Snapshot) {
    const linked = new Map(projects.list().map((p) => [p.id, p]));
    const wanted = new Map<
      string,
      { repository: string; number: number; root: string }
    >();
    for (const { projectId, number } of [
      ...workflows.pullsSince(results.since),
      ...launches.map((a) => ({ ...a, number: a.prNumber })),
    ]) {
      const project = linked.get(projectId);
      const repository = project?.repository.toLowerCase();
      if (repository && number && !project!.services.code.pausedAt)
        wanted.set(urlOf(repository, number), {
          ...{ repository, number, root: project!.sourceId },
        });
    }
    listed = new Map(data.prs.map((pr) => [pr.url.toLowerCase(), pr]));
    // The reviews that ended since the last read.
    const ends = results.ends();
    const ended = Map.groupBy(
      launches.filter(({ profile, requestId }) => {
        const end = ends.get(requestId);
        return (
          isReview({ use: profile }) &&
          end &&
          !end.known &&
          hasRested(Date.parse(end.at))
        );
      }),
      ({ prNumber = 0, projectId }) => {
        const repository = linked.get(projectId)?.repository;
        return repository && urlOf(repository, prNumber);
      },
    );
    const settle = (url: string) =>
      ended.get(url)?.forEach((a) => results.settle(a.requestId));
    await inBatches(
      [...wanted],
      async ([url, { number, repository, root }]) => {
        const pr = listed.get(url);
        const before = results.pull(url);
        if (pr) {
          tried.delete(url);
          if (pr.ci === "failed" && pr.headRefOid)
            results.fail(url, pr.headRefOid);
          const stamp = stampOf(pr, data);
          if (before?.stamp !== stamp || before.state !== "open") {
            const found = await services
              .readFindings(repository, number, stamp, quietly)
              .catch(() => undefined);
            if (!found || closed) return;
            await see(url, root, found, stamp);
          }
          if (!pullsProblem(data.errors, repository)) settle(url);
          return;
        }
        // It was merged or closed, so this is the last time, unless a review ended since.
        const isOver = before && before.state !== "open";
        if (
          pullsProblem(data.errors, repository) ||
          (isOver && !ended.has(url)) ||
          isLater(url)
        )
          return;
        // The merge can have come just after an answer that is kept.
        const found = await services
          .readFindings(repository, number, "", "fresh")
          .catch(() => undefined);
        if (!found || closed) return;
        await see(url, root, found);
        if (closed) return;
        settle(url);
        if (results.pull(url)?.state !== "open") tried.delete(url);
      },
    );
    for (const { dismissed, id, pull, state } of workflows.since(
      results.since,
    )) {
      const pr = pull && listed.get(pull.url.toLowerCase());
      if (pr && !dismissed && state.kind === "ready")
        workflows.noteCi(id, pr.ci === "pending");
    }
  }

  async function look(data: Snapshot) {
    const launches = launchesOf(projects.list());
    noteQuestions(launches, data);
    await noteEnds(launches, data);
    if (!closed) await notePulls(launches, data);
  }

  // What the final check says about the findings of its pull request. A list that does not
  // fit, or that is empty, changes nothing. The answer of the check counts all the same.
  function judge(run: Run, value: unknown) {
    const { data } = judged.safeParse(value);
    if (!data?.length || !run.pull) return false;
    const url = run.pull.url.toLowerCase();
    const known = new Map(findingsOf(url).map((f) => [f.id, f]));
    const ids = data.flatMap((row) => row.ids);
    if (new Set(ids).size < ids.length || !ids.every((id) => known.has(id)))
      return false;
    const own = run.next.final?.check.bot?.id;
    const wrote = (id: string) => {
      const launch = known.get(id)!.launch;
      return launch ? projects.assignment(launch)?.botId : undefined;
    };
    results.judge(
      url,
      data.flatMap(({ ids, value }) => {
        const problem = firstOf(ids);
        return ids.map((id) => ({
          ...{ id, problem },
          // A bot never judges what it wrote.
          importance: own && wrote(id) === own ? null : value,
        }));
      }),
      iso(Date.now()),
    );
    return true;
  }

  const projectsAt = (sourceId: string) =>
    projects.all().filter((p) => p.sourceId === sourceId);

  function show(
    { repository, sourceId }: DuckyProject,
    // What the costs know of each launch.
    known: Map<string, { botId?: string; cost?: Cost }>,
    about?: About,
  ): Results {
    const now = Date.now();
    const own = projectsAt(sourceId);
    const ids = new Set(own.map((p) => p.id));
    const runs = workflows
      .since(results.since)
      .filter((run) => ids.has(run.projectId));
    const runOf = new Map(runs.map((run) => [run.id, run]));
    const moves = Map.groupBy(workflows.moves(), (m) => m.runId);
    const ends = results.ends();
    const questions = Map.groupBy(results.questions(), (q) => q.requestId);
    const all = own.flatMap((p) => projects.assignments(p.id));
    const launches = recentIn(all).sort((a, b) =>
      a.createdAt < b.createdAt ? -1 : 1,
    );
    const launchOf = new Map(launches.map((a) => [a.requestId, a]));
    const writers = new Map(
      projects
        .allAssignments()
        .flatMap((a) =>
          a.agentId && !a.existingAgentId ? [[a.agentId, a]] : [],
        ),
    );
    const asks = projects.allPublications();
    // `ofRun` is the one of its workflow.
    const numberOf = (a: Assignment, ofRun?: number) =>
      a.prNumber ??
      ofRun ??
      asks.find((p) => p.agentId === a.agentId && p.prNumber)?.prNumber;
    const numbers = new Set<number>();
    const steps = launches.map((a): ResultStep => {
      const run = runOf.get(a.workflow ?? a.requestId);
      const pull = numberOf(a, run?.pull?.number);
      if (pull) numbers.add(pull);
      const { endedAt, end } = endOf(a, run);
      const asked = (questions.get(a.requestId) ?? []).reduce(
        (sum, q) =>
          sum +
          Math.max(
            0,
            Math.min(now, ...timesOf(q.until, endedAt)) - Date.parse(q.since),
          ),
        0,
      );
      // A message goes on with the model of its agent, which can be from before the update.
      const writer = writers.get(a.existingAgentId ?? "");
      const { readyAt, waited } = waitOf(a, run);
      return {
        ...{ id: a.requestId, projectId: a.projectId, runId: run?.id },
        step: run && shownStep(a, run),
        ...{ taskId: a.taskId ?? run?.taskId, pull, use: a.profile },
        botId: a.botId ?? known.get(a.requestId)?.botId,
        provider: a.provider,
        account: a.account,
        model: a.model ?? writer?.model,
        reasoning: a.reasoning ?? writer?.reasoning,
        instructions: a.instructions ?? writer?.instructions,
        ...{ readyAt, endedAt, end, waited, asked },
        ...(a.status === "failed"
          ? { reason: "Its tool did not start it." }
          : {
              startedAt: a.createdAt,
              cost: { known: known.get(a.requestId)?.cost },
            }),
      };
    });

    // The pull requests with work from before the first record.
    function olderPulls() {
      const ofRuns = workflows.pullsBefore(results.since);
      return new Set(
        all
          .filter((a) => a.createdAt < results.since)
          .map((a) => numberOf(a, ofRuns.get(a.workflow ?? a.requestId))),
      );
    }

    function endOf(
      a: Assignment,
      run?: Run,
    ): Pick<ResultStep, "end" | "endedAt"> {
      if (a.status === "failed") return { end: "unstarted" };
      const saved = ends.get(a.requestId);
      if (saved) return { end: saved.outcome, endedAt: saved.at };
      // Its agent was archived, or got other work, before Ducky saw it at rest.
      const reviewed = run?.reviews?.[a.requestId];
      if (reviewed)
        return {
          endedAt: reviewed.at,
          end: reviewed.end === "done" ? "finished" : reviewed.end,
        };
      const step = run && stepOf(a, run);
      return step && run.done?.includes(step) ? { end: "finished" } : {};
    }

    // Since when a launch could start, and what held it back.
    function waitOf(a: Assignment, run?: Run) {
      const start = Date.parse(a.createdAt);
      const step = run && stepOf(a, run);
      if (!step || step === "code") {
        const readyAt = a.readyAt ?? a.askedAt ?? a.createdAt;
        const place = Math.max(0, start - Date.parse(readyAt));
        return { readyAt, waited: { ...none(), place } };
      }
      const all = moves.get(run.id) ?? [];
      const last = all.findLastIndex((m) => Date.parse(m.at) <= start);
      let first = last;
      if (all[last]?.step === step)
        while (first > 0 && all[first - 1].step === step) first--;
      // The final checks and what they ask for follow each other in one step.
      const before = launches
        .filter(
          (other) =>
            other.workflow === run.id &&
            other.createdAt < a.createdAt &&
            step !== "review" &&
            stepOf(other, run) === step,
        )
        .at(-1);
      const from = Math.min(
        start,
        Math.max(
          all[first]?.step === step ? Date.parse(all[first].at) : start,
          before
            ? Date.parse(ends.get(before.requestId)?.at ?? before.createdAt)
            : 0,
        ),
      );
      return {
        readyAt: iso(from),
        waited: lengthOf(holdsIn(all, from, start)),
      };
    }

    // The reviewers and the final checks that never started.
    for (const run of runs) {
      const over = run.dismissed || run.state.kind === "stopped";
      const shared = {
        ...{ projectId: run.projectId, runId: run.id, taskId: run.taskId },
        ...{ pull: run.pull?.number, waited: none(), asked: 0 },
        readyAt:
          moves.get(run.id)?.find((m) => m.step === "review")?.at ??
          run.createdAt,
      };
      const never = over && !run.unsure?.length && noTurn;
      for (const { bot, profile: use, requestId: id } of run.next.review ??
        []) {
        if (launchOf.has(id)) continue;
        const skipped = run.skipped?.reasons[id];
        const reason =
          skipped ??
          (run.reviews?.[id]?.end === "failed"
            ? "Ducky could not start it."
            : never);
        if (reason)
          steps.push({
            ...{ id, use, botId: bot?.id, reason, step: "review", ...shared },
            end: skipped ? "skipped" : "unstarted",
          });
      }
      const check = run.next.final?.check;
      if (check && never && !run.checks?.some((c) => launchOf.has(c.requestId)))
        steps.push({
          ...{ id: run.id + " final", use: check.profile, reason: never },
          ...{ botId: check.bot?.id, end: "unstarted", ...shared },
          step: "final",
        });
      if (run.pull) numbers.add(run.pull.number);
    }

    const isAsked =
      about &&
      isAbout(about, [
        ...steps,
        ...runs.map((run) => ({ taskId: run.taskId, pull: run.pull?.number })),
      ]);
    // Each one that Ducky has, also from before the other records.
    const checks = about
      ? []
      : workflows.checked().flatMap(({ checks = [], id, projectId }) =>
          ids.has(projectId)
            ? checks.map((check) => ({
                ...{ ...toResultCheck(check), projectId, runId: id },
                botId: known.get(check.requestId)?.botId,
              }))
            : [],
        );
    const older = about ? undefined : olderPulls();
    const pulls: Results["pulls"] = [];
    const findings: ResultFinding[] = [];
    const stepOfId = new Map(steps.map((s) => [s.id, s]));
    const here = inDucky();
    for (const number of [...numbers].sort((a, b) => a - b)) {
      const key = urlOf(repository, number);
      const url = pullAt(repository, number);
      const saved = results.pull(key);
      if (!saved || (isAsked && !isAsked({ pull: number }))) continue;
      const { files, lines, mergedAt, state, type } = saved;
      pulls.push({
        ...{ number, url, state, mergedAt, type, lines, files },
        failures: results.failures(key),
        older: older?.has(number) || undefined,
      });
      const settled = settledOf(results.judgments(key));
      for (const { at, commit, fate, id, launch, lines, review } of [
        ...(here.get(key) ?? []),
        ...results
          .findings(key)
          // The number of a comment grows with time.
          .sort((a, b) => parseFloat(a.id) - parseFloat(b.id)),
      ]) {
        const step = launch ? stepOfId.get(launch) : undefined;
        // Anybody can copy a mark, so it has to fit. The text of a test is about what it
        // did not try.
        const fits = step?.pull === number && canPost(step.use);
        if (fits && review && testsProduct(step.use)) continue;
        const { byYou, importance, problem } = settled.get(id) ?? {};
        findings.push({
          ...{ id, pull: number, at, fate, commit, lines, importance, problem },
          stepId: fits ? step.id : undefined,
          url: linkTo(url, { id, review }),
          byYou: byYou || undefined,
        });
      }
    }

    // Only what a reviewer sent says that it has no other finding.
    const sent = new Set(
      runs
        .filter((run) => run.next.local)
        .flatMap((run) => local.reviews(run.id).map((r) => r.id)),
    );
    for (const step of steps) {
      if (!isReview(step) || !step.startedAt) continue;
      if (sent.has(step.id) || runOf.get(step.runId ?? "")?.next.local) {
        step.findings = sent.has(step.id) ? "known" : "unsure";
        continue;
      }
      const { marked } = launchOf.get(step.id)!;
      const { endedAt = "", startedAt } = step;
      const until = Date.parse(endedAt) + showsWithin;
      step.findings =
        marked === undefined
          ? "private"
          : marked &&
              step.end === "finished" &&
              ends.get(step.id)?.known &&
              !findings.some(
                (f) =>
                  !f.stepId &&
                  f.pull === step.pull &&
                  f.at >= startedAt &&
                  Date.parse(f.at) <= until,
              )
            ? "known"
            : "unsure";
    }

    const pullOf = new Map(pulls.map((p) => [p.number, p]));
    const stepsOf = Map.groupBy(steps, (s) => s.runId);
    const works = runs.map((run): ResultWork => {
      const own = stepsOf.get(run.id) ?? [];
      const from = Date.parse(run.createdAt);
      const pull = run.pull && pullOf.get(run.pull.number);
      const merged = pull?.mergedAt && Date.parse(pull.mergedAt);
      const until = merged || now;
      const all = moves.get(run.id) ?? [];
      const holds = holdsIn(all, from, until);
      // A ready one that the owner took out of the list still waits for their merge.
      const last = all.at(-1);
      if (merged && last?.kind === "over" && all.at(-2)?.kind === "you")
        holds.push({ kind: "you", from: Date.parse(last.at), to: merged });
      const checks = run.checks ?? [];
      const events = checks.flatMap((c) => c.events);
      const over = !merged && last?.kind === "over" ? last.at : undefined;
      // Those of the agents, then those after a final check, until something happens to it.
      const asked: Hold[] = [
        ...own.flatMap(({ endedAt, id }) =>
          (questions.get(id) ?? []).map((q) => [q.since, q.until, endedAt]),
        ),
        ...checks.flatMap(({ answer, events }) =>
          [
            ...(answer?.kind === "ask" ? [answer.at] : []),
            ...events.flatMap((e) => (e.kind === "asked" ? [e.at] : [])),
          ].map((at) => [at, events.find((e) => e.at > at)?.at, over]),
        ),
      ].map(([since, ...ends]) => ({
        ...{ kind: "you", from: Date.parse(since!) },
        to: Math.min(until, ...timesOf(...ends)),
      }));
      const sent = events.filter((e) => e.kind === "sent");
      const byOwner = launches.filter(
        (a) =>
          !a.workflow &&
          a.profile === "review-fixer" &&
          a.prNumber === run.pull?.number &&
          a.createdAt > run.createdAt,
      );
      const { length: words } = sent.filter((e) => e.text !== undefined);
      return {
        ...{ id: run.id, projectId: run.projectId, taskId: run.taskId },
        ...{ pull: run.pull?.number, startedAt: run.createdAt },
        waited: lengthOf([...holds, ...asked]),
        asked: lengthOf(asked).you,
        sentBack: sent.length - words - timesAsked(run),
        conflicts: (run.next.conflicts?.requestIds ?? []).filter((id) =>
          launchOf.has(id),
        ).length,
        questions: asked.length,
        changes: words + (run.pull ? byOwner.length : 0),
      };
    });
    return {
      ...{ since: results.since, repository, findings, pulls, checks },
      steps: isAsked ? steps.filter(isAsked) : steps,
      works: isAsked ? works.filter(isAsked) : works,
      causes: results.causes(sourceId),
    };
  }

  const gone = () =>
    refuse(
      409,
      `This finding is no longer on ${codeName()}. Refresh the page.`,
    );

  return {
    judge,
    // What the final check has to judge. It reads the code service, so that nothing is
    // missing, unless `stamp` says that the pull request did not change since the last
    // time.
    async toJudge(
      { number, url }: NonNullable<Run["pull"]>,
      { repository, sourceId }: DuckyProject,
      stamp?: string,
      // What the code service just said, if the caller read it.
      known?: Findings,
    ) {
      const key = url.toLowerCase();
      if (!stamp || results.pull(key)?.stamp !== stamp) {
        const found =
          known ??
          (await services.readFindings(
            ...([repository, number, "", "fresh"] as const),
          ));
        await see(key, sourceId, found, stamp);
      }
      return findingsOf(key).flatMap(({ id, launch, review }) => {
        const use = launch && projects.assignment(launch)?.profile;
        return review && use && testsProduct(use)
          ? []
          : {
              id,
              link: linkTo(url, { id, review }),
            };
      });
    },
    // In the background, one time after the other.
    follow(data: Snapshot): Promise<void> {
      looking ??= look(data)
        .catch(() => {
          if (!closed)
            process.stderr.write(
              "Ducky could not note the results of the bots.\n",
            );
        })
        .finally(() => {
          looking = undefined;
        });
      return looking;
    },
    noted: () => looking ?? Promise.resolve(),
    // Of the whole project, or only of what is asked, then without its costs.
    async show(project: DuckyProject, about?: About): Promise<Results> {
      const ids = projectsAt(project.sourceId).map((p) => p.id);
      return show(project, await costEngine.ofLaunches(ids, !about), about);
    },
    // What the owner says about a finding, or about a problem.
    change(project: DuckyProject, request: ResultsRequest): Answer {
      const at = iso(Date.now());
      if (request.type === "cause") {
        const { cause, item } = request;
        if (cause === undefined) results.removeCause(project.sourceId, item);
        else if ("pull" in item && item.pull === cause)
          return refuse(400, "A pull request cannot be its own cause.");
        else results.setCause(project, item, cause, at);
        return ok();
      }
      const { id, pull } = request;
      const url = urlOf(project.repository, pull);
      const settled = settledOf(results.judgments(url));
      const all = findingsOf(url).map(({ id }) => ({
        id,
        ...settled.get(id),
      }));
      const finding = all.find((f) => f.id === id);
      if (!finding) return gone();
      if (request.type === "judge") {
        const { importance } = request;
        const before = new Map(
          results
            .judgments(url)
            .flatMap((j) => (j.by === "you" ? [[j.id, j]] : [])),
        );
        results.choose(
          url,
          problemOf(all, finding).map(({ id }) => ({
            ...{ id, importance },
            problem: before.get(id)?.problem ?? null,
          })),
          at,
        );
        return ok();
      }
      if (request.with === id) return refuse(400, "Choose another finding.");
      const target = all.find((f) => f.id === request.with);
      if (request.with && !target) return gone();
      results.choose(
        url,
        regroup(all, finding, target).map(
          ({ id, importance = null, problem }) => ({ id, importance, problem }),
        ),
        at,
      );
      return ok();
    },
    // The pull requests that last changed the lines which this one changes or removes.
    // Only this Mac is asked.
    async suggest(project: DuckyProject, number: number): Promise<Answer> {
      const run = workflows
        .since(results.since)
        .find((r) => r.pull?.number === number && r.projectId === project.id);
      const url = urlOf(project.repository, number);
      const { git } = services;
      const root = project.sourceId;
      const launches = projects.assignments(project.id);
      const asks = projects.allPublications();
      const author =
        run?.id ??
        launches.find((a) =>
          asks.some((p) => p.prNumber === number && p.agentId === a.agentId),
        )?.requestId;
      const unread = refuse(
        409,
        "Ducky cannot tell which pull requests changed these lines before. Enter the number yourself.",
      );
      const main = await git.defaultBranch(root).catch(() => null);
      const landing =
        main &&
        (await landingOf(git, root, main, number).catch(() => undefined));
      const branches = author
        ? await git.branchesOf(root, launchBranch(author)).catch(() => [])
        : [];
      const bases = [results.pull(url)?.base, main].filter((b) => !!b);
      const tips = [
        branches.length === 1 ? branches[0] : undefined,
        listed.get(url)?.headRefOid,
        launches.find((a) => a.prNumber === number && a.revision)?.revision,
      ].filter((tip) => !!tip);
      // This Mac may not have the commits of some.
      const changes = [
        ...(landing ? [landing] : []),
        ...tips.flatMap((head) =>
          bases.map((base) => ({ base: base!, head: head! })),
        ),
      ];
      for (const { base, head } of changes) {
        const written = await writersOf(git, root, base, head).catch(() => {});
        if (!written) continue;
        written.delete(number);
        return ok({
          pulls: [...written]
            .map(([number, lines]) => ({ number, lines }))
            .sort((a, b) => b.lines - a.lines || b.number - a.number)
            .slice(0, 5),
        } satisfies Suspects);
      }
      return unread;
    },
    close() {
      closed = true;
    },
  };
}

// The step of the workflow that a launch belongs to.
function stepOf({ requestId }: Assignment, run: Run): StepId | undefined {
  const { conflicts, fix, review } = run.next;
  const { sends = [] } = run.local ?? {};
  if (requestId === run.id) return "code";
  if (requestId === fix?.requestId) return "fix";
  if (sends.some((s) => s.requestId === requestId)) return "fix";
  if (review?.some((r) => r.requestId === requestId)) return "review";
  if (conflicts?.requestIds.includes(requestId)) return "conflicts";
  return "final";
}

// The same for the page. What a final check sends back is a fix. The answer to a blocked
// agent and the approval of a design are no step.
function shownStep(a: Assignment, run: Run): StepId | undefined {
  if (
    [
      ...["block-checker", "block-fixer", "design-checker"],
      "result-checker",
    ].includes(a.profile)
  )
    return;
  const step = stepOf(a, run);
  const isCheck = run.checks?.some((c) => c.requestId === a.requestId);
  return step === "final" && !isCheck ? "fix" : step;
}

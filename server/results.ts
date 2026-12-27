// What each bot brought. `follow` records what no other table keeps, and `show` puts it
// together with the launches and the workflows. It decides nothing about a bot.
import { chatJobs } from "../shared/chat.ts";
import { type Findings, type Thread } from "../shared/findings.ts";
import { launchBranch } from "../shared/launch.ts";
import { agentIdOf, agentOf, hasRested } from "../shared/launches.ts";
import { type Cost } from "../shared/schema/costs.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { canPost } from "../shared/schema/profiles.ts";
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
import { isReview } from "../shared/results.ts";
import { testsProduct } from "../shared/testing.ts";
import { type createCosts } from "./costs.ts";
import { stampOf } from "./findings.ts";
import { pullIn } from "./git.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { inBatches, quietly } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";
import { type Judgment, type SavedFinding } from "./storage/results.ts";
import { type Move } from "./storage/workflows.ts";

// GitHub is asked again after a failure, each time later.
const retryAfter = 10 * 60_000;

const day = 24 * 60 * 60_000;

// A review can still show on GitHub this long after its agent ended.
const showsWithin = 2 * 60_000;

const urlOf = (repository: string, number: number) =>
  `https://github.com/${repository}/pull/${number}`.toLowerCase();

const timesOf = (...dates: (string | null | undefined)[]) =>
  dates.flatMap((date) => (date ? [Date.parse(date)] : []));

const iso = (time: number) => new Date(time).toISOString();

const none = (): Waits => ({ place: 0, ci: 0, you: 0 });

const fateOf = ({ answered, fix, resolved }: Thread): Fate =>
  fix ? "fixed" : answered ? "refused" : resolved ? "closed" : "open";

// What Ducky keeps of the findings that GitHub has now.
function toSave({ commits = [], texts = [], threads }: Findings) {
  const threaded = threads.flatMap((thread): SavedFinding[] => {
    const { at, fix, id, launch } = thread;
    if (!at) return [];
    const commit = fix ? commits.find((c) => c.id.startsWith(fix)) : undefined;
    return [
      {
        ...{ id: String(id), at, launch, fate: fateOf(thread) },
        ...{ commit: commit ? commit.id : fix, lines: commit?.lines },
      },
    ];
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
            importance: (r.byItself ? chosen : importance) ?? undefined,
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
    projects,
    results,
    workflows,
  }: Pick<Stores, "projects" | "results" | "workflows">,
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

  // The launches of these projects since Ducky records. A conversation is no step.
  const launchesOf = (found: Pick<DuckyProject, "id">[]) =>
    found
      .flatMap((p) => projects.assignments(p.id))
      .filter(
        (a) => a.createdAt >= results.since && !chatJobs.includes(a.profile),
      );

  function see(
    url: string,
    found: Findings,
    stamp = results.pull(url)?.stamp ?? "",
  ) {
    const { base, state = "OPEN", ...pull } = found.pull ?? {};
    const known = new Map(results.findings(url).map((f) => [f.id, f]));
    results.savePull(
      url,
      {
        ...{ ...pull, base, stamp },
        state: state.toLowerCase() as Lowercase<typeof state>,
      },
      toSave(found)
        .filter((f) => f.at >= results.since)
        .map((f) => {
          // GitHub does not list a commit any more after a rebase.
          const before = known.get(f.id);
          return !f.lines && f.commit && before?.commit?.startsWith(f.commit)
            ? { ...f, commit: before.commit, lines: before.lines }
            : f;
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
    const wanted = new Map<string, { repository: string; number: number }>();
    for (const { projectId, number } of [
      ...workflows.pullsSince(results.since),
      ...launches.map((a) => ({ ...a, number: a.prNumber })),
    ]) {
      const repository = linked.get(projectId)?.repository.toLowerCase();
      if (repository && number)
        wanted.set(urlOf(repository, number), { repository, number });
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
    await inBatches([...wanted], async ([url, { number, repository }]) => {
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
          see(url, found, stamp);
        }
        if (!data.errors.github) settle(url);
        return;
      }
      // It was merged or closed, so this is the last time, unless a review ended since.
      const isOver = before && before.state !== "open";
      if (data.errors.github || (isOver && !ended.has(url)) || isLater(url))
        return;
      // The merge can have come just after an answer that is kept.
      const found = await services
        .readFindings(repository, number, "", "fresh")
        .catch(() => undefined);
      if (!found || closed) return;
      see(url, found);
      settle(url);
      if (results.pull(url)?.state !== "open") tried.delete(url);
    });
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
    const known = new Map(results.findings(url).map((f) => [f.id, f]));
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
    costs: Map<string, Cost>,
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
    const launches = launchesOf(own).sort((a, b) =>
      a.createdAt < b.createdAt ? -1 : 1,
    );
    const launchOf = new Map(launches.map((a) => [a.requestId, a]));
    const asks = projects.allPublications();
    const numberOf = (a: Assignment, run?: Run) =>
      a.prNumber ??
      run?.pull?.number ??
      asks.find((p) => p.agentId === a.agentId && p.prNumber)?.prNumber;
    const numbers = new Set<number>();
    const steps = launches.map((a): ResultStep => {
      const run = runOf.get(a.workflow ?? a.requestId);
      const pull = numberOf(a, run);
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
      // A message goes on with the bot and the model of its agent.
      const writer = a.existingAgentId
        ? launches.find((other) => other.agentId === a.existingAgentId)
        : undefined;
      const { readyAt, waited } = waitOf(a, run);
      return {
        ...{ id: a.requestId, projectId: a.projectId, runId: run?.id },
        ...{ taskId: a.taskId ?? run?.taskId, pull, use: a.profile },
        ...{ botId: a.botId ?? writer?.botId, provider: a.provider },
        account: a.account,
        model: a.model ?? writer?.model,
        reasoning: a.reasoning ?? writer?.reasoning,
        instructions: a.instructions ?? writer?.instructions,
        ...{ readyAt, endedAt, end, waited, asked },
        ...(a.status === "failed"
          ? { reason: "Its tool did not start it." }
          : {
              startedAt: a.createdAt,
              cost: { known: costs.get(a.requestId) },
            }),
      };
    });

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
      const never =
        over && !run.unsure?.length && "The workflow ended before its turn.";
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
            ...{ id, use, botId: bot?.id, reason, ...shared },
            end: skipped ? "skipped" : "unstarted",
          });
      }
      const check = run.next.final?.check;
      if (check && never && !run.checks?.some((c) => launchOf.has(c.requestId)))
        steps.push({
          ...{ id: run.id + " final", use: check.profile, reason: never },
          ...{ botId: check.bot?.id, end: "unstarted", ...shared },
        });
      if (run.pull) numbers.add(run.pull.number);
    }

    const pulls: Results["pulls"] = [];
    const findings: ResultFinding[] = [];
    const stepOfId = new Map(steps.map((s) => [s.id, s]));
    for (const number of [...numbers].sort((a, b) => a - b)) {
      const key = urlOf(repository, number);
      const url = `https://github.com/${repository}/pull/${number}`;
      const saved = results.pull(key);
      if (!saved) continue;
      const { files, lines, mergedAt, state, type } = saved;
      pulls.push({
        ...{ number, url, state, mergedAt, type, lines, files },
        failures: results.failures(key),
      });
      const settled = settledOf(results.judgments(key));
      for (const { at, commit, fate, id, launch, lines, review } of results
        .findings(key)
        // The number of a comment grows with time.
        .sort((a, b) => parseFloat(a.id) - parseFloat(b.id))) {
        const step = launch ? stepOfId.get(launch) : undefined;
        // Anybody can copy a mark, so it has to fit. The text of a test is about what it
        // did not try.
        const fits = step?.pull === number && canPost(step.use);
        if (fits && review && testsProduct(step.use)) continue;
        const { byYou, importance, problem } = settled.get(id) ?? {};
        findings.push({
          ...{ id, pull: number, at, fate, commit, lines, importance, problem },
          stepId: fits ? step.id : undefined,
          url:
            url +
            (review ? `#pullrequestreview-${review}` : `#discussion_r${id}`),
          byYou: byYou || undefined,
        });
      }
    }

    for (const step of steps) {
      if (!isReview(step) || !step.startedAt) continue;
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
      for (const { endedAt, id } of own)
        for (const q of questions.get(id) ?? [])
          holds.push({
            ...{ kind: "you", from: Date.parse(q.since) },
            to: Math.min(until, ...timesOf(q.until, endedAt)),
          });
      const events = (run.checks ?? []).flatMap((c) => c.events);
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
        waited: lengthOf(holds),
        sentBack: sent.length - words,
        conflicts: (run.next.conflicts?.requestIds ?? []).filter((id) =>
          launchOf.has(id),
        ).length,
        questions:
          own.reduce((n, s) => n + (questions.get(s.id)?.length ?? 0), 0) +
          events.filter((e) => e.kind === "asked").length,
        changes: words + (run.pull ? byOwner.length : 0),
      };
    });
    return {
      ...{ since: results.since, repository, steps, findings, pulls, works },
      causes: results.causes(sourceId),
    };
  }

  // The findings about the same problem as this one.
  function groupOf(url: string, id: string) {
    const settled = settledOf(results.judgments(url));
    const problem = settled.get(id)?.problem;
    const ids = problem
      ? [...settled].flatMap(([other, s]) =>
          s.problem === problem ? [other] : [],
        )
      : [id];
    const [importance] = ids.flatMap((id) => settled.get(id)?.importance ?? []);
    return { ids, importance };
  }

  const gone = () =>
    refuse(409, "This finding is no longer on GitHub. Refresh the page.");

  return {
    judge,
    // What the final check has to judge. It reads GitHub, so that nothing is missing, unless
    // `stamp` says that the pull request did not change since the last time.
    async toJudge(run: Run, repository: string, stamp?: string) {
      const { number, url } = run.pull!;
      const key = url.toLowerCase();
      if (!stamp || results.pull(key)?.stamp !== stamp) {
        const found = await services.readFindings(
          ...([repository, number, "", "fresh"] as const),
        );
        see(key, found, stamp);
      }
      return results.findings(key).flatMap(({ id, launch, review }) => {
        const use = launch && projects.assignment(launch)?.profile;
        return review && use && testsProduct(use)
          ? []
          : {
              id,
              link:
                url +
                (review
                  ? `#pullrequestreview-${review}`
                  : `#discussion_r${id}`),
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
    async show(project: DuckyProject): Promise<Results> {
      const ids = projectsAt(project.sourceId).map((p) => p.id);
      return show(project, await costEngine.ofLaunches(ids));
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
      const known = new Set(results.findings(url).map((f) => f.id));
      if (!known.has(id)) return gone();
      const before = new Map(
        results
          .judgments(url)
          .flatMap((j) => (j.by === "you" ? [[j.id, j]] : [])),
      );
      const { ids, importance: current = null } = groupOf(url, id);
      if (request.type === "judge") {
        const { importance } = request;
        results.choose(
          url,
          ids.map((id) => ({
            ...{ id, importance },
            problem: before.get(id)?.problem ?? null,
          })),
          at,
        );
        return ok();
      }
      const others = ids.filter((other) => other !== id);
      const target = request.with;
      if (target === id) return refuse(400, "Choose another finding.");
      if (target && !known.has(target)) return gone();
      if (target && others.includes(target)) return ok();
      const group = target ? groupOf(url, target) : undefined;
      const joined = [...(group?.ids ?? []), id];
      // Each group keeps the importance that the page showed.
      const rows = (ids: string[], importance: Judgment["importance"]) =>
        ids.map((id) => ({
          ...{ id, importance: before.get(id)?.importance ?? null },
          problem: firstOf(ids),
          ...(importance && { importance }),
        }));
      results.choose(
        url,
        [
          ...rows(others, others.length ? current : null),
          ...rows(joined, group?.importance ?? current),
        ],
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
      const landed =
        main && (await git.landedIn(root, main, number).catch(() => undefined));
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
        ...(landed ? [[landed + "^", landed]] : []),
        ...tips.flatMap((tip) => bases.map((base) => [base, tip])),
      ];
      for (const [base, tip] of changes) {
        const written = await git.writersOf(root, base!, tip!).catch(() => {});
        if (!written) continue;
        const lines = new Map<number, number>();
        for (const { lines: more, title } of written) {
          const other = pullIn(title);
          if (other && other !== number)
            lines.set(other, (lines.get(other) ?? 0) + more);
        }
        return ok({
          pulls: [...lines]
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

// The name of a problem: its oldest finding.
const firstOf = (ids: string[]) =>
  ids.toSorted((a, b) => parseFloat(a) - parseFloat(b) || (a < b ? -1 : 1))[0];

// The step of the workflow that a launch belongs to.
function stepOf({ requestId }: Assignment, run: Run): StepId | undefined {
  const { conflicts, fix, review } = run.next;
  if (requestId === run.id) return "code";
  if (requestId === fix?.requestId) return "fix";
  if (review?.some((r) => r.requestId === requestId)) return "review";
  if (conflicts?.requestIds.includes(requestId)) return "conflicts";
  return "final";
}

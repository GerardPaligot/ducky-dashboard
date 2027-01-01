// The reports of the bots of a workflow: which bot sends one, how it gets its key, and what
// Ducky takes.
import {
  canPost,
  profileOf,
  type ProfileId,
} from "../shared/schema/profiles.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type LocalReport, type SentReport } from "../shared/schema/reports.ts";
import { type Publication } from "../shared/schema/publish.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Run, type StepId } from "../shared/schema/workflows.ts";
import { reviewAsks, timesAsked } from "../shared/final.ts";
import { problemsOfFinding } from "../shared/finding-kinds.ts";
import { partsAsked, problemsOfParts } from "../shared/parts.ts";
import {
  linesFor,
  problemsOfProof,
  textsOfProof,
  toldOf,
} from "../shared/proofs.ts";
import { mostLines } from "../shared/schema/proofs.ts";
import { leakOf, reviewPath, withoutLine } from "../shared/local.ts";
import {
  countBugs,
  reportFormat,
  reportLimits,
  reportRows,
  reportRules,
  reportLabel,
  reportState,
  type Reporter,
  type ReportWay,
} from "../shared/reports.ts";
import { leftOut } from "../shared/reviewer-choice.ts";
import { checksTests, testsProduct } from "../shared/testing.ts";
import { opensItself } from "../shared/workflows-steps.ts";
import { type ReviewKey } from "./access.ts";
import { type Context } from "./context.ts";
import { hashOf, withoutAddresses } from "./leads.ts";
import { laterThan, listOf, nameIn, type KnownList } from "./proofs.ts";
import {
  filesAt,
  giveKey,
  incorrect,
  isAlive,
  over,
  repeated,
  titlesFor,
  uncheckedTitles,
  type Problem,
} from "./reviews.ts";
import { ok, type Answer } from "./route.ts";
import { askedIn, committingOf, openingOf } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { rooted, rootOfWork } from "./located.ts";
import { type HiddenTitle } from "../shared/lessons.ts";

type Known = {
  projects: Pick<
    Stores["projects"],
    "assignment" | "lastPublications" | "publication"
  >;
};

// The message of Open PR to the author, where the owner opens the pull requests.
const openedByHand = (
  { next, createdAt }: Run,
  code: Assignment | undefined,
  last: Publication[],
) =>
  next.open
    ? undefined
    : last.find(
        (p) =>
          p.agentId === code?.agentId &&
          p.requestId !== next.local?.requestId &&
          Date.parse(p.createdAt) >= Date.parse(createdAt),
      );

// Each launch and message of a workflow that started and whose bot sends a report, in the
// order of the work. Never one of the Chief of Staff, or an answer to a blocked agent.
export function reportersOf({ projects }: Known, run: Run): Reporter[] {
  const { botId, checks = [], improved = [], local, next } = run;
  const code = projects.assignment(run.id);
  const launched = (step: StepId, requestId?: string): Reporter[] => {
    const record = requestId && projects.assignment(requestId);
    if (!record) return [];
    const { existingAgentId, profile } = record;
    // A message to the author names no bot.
    const by = record.botId ?? (existingAgentId ? botId : undefined);
    return [{ id: record.requestId, by, use: profile, step }];
  };
  const asked = (step: StepId, sent?: Publication): Reporter[] =>
    sent && code
      ? [{ id: sent.requestId, by: botId, use: code.profile, step }]
      : [];
  const publication = (step?: { requestId: string }) =>
    step && projects.publication(step.requestId);
  const opening = asked(
    "open",
    next.open
      ? publication(next.open)
      : code && !next.local?.stays
        ? openedByHand(run, code, projects.lastPublications())
        : undefined,
  );
  return [
    ...(opensItself(run) ? launched("code", run.id) : []),
    ...asked("commit", publication(next.local)),
    ...(next.local ? [] : opening),
    ...(next.review ?? []).flatMap((r) => launched("review", r.requestId)),
    ...(next.local
      ? (local?.sends ?? []).flatMap((s) => launched("fix", s.requestId))
      : [next.fix, ...improved].flatMap((s) => launched("fix", s?.requestId))),
    ...(next.local ? opening : []),
    ...(next.conflicts?.requestIds ?? []).flatMap((id) =>
      launched("conflicts", id),
    ),
    ...checks
      .flatMap((c) => c.events)
      .flatMap((e) =>
        e.kind === "sent" ? launched("final", e.requestId) : [],
      ),
  ];
}

export type Work = {
  run: Run;
  // Its launch, or its message in the shape of one.
  record: Assignment;
  profile: ProfileId;
  step: StepId;
  botId?: string;
};

// The workflow that this launch or message works for, if its bot sends a report.
export function workOf(
  stores: Pick<Stores, "projects" | "workflows">,
  id: string,
): Work | undefined {
  const { projects, workflows } = stores;
  const launch = projects.assignment(id);
  const sent = launch ? undefined : projects.publication(id);
  const run = launch
    ? workflows.run(launch.workflow ?? id)
    : sent &&
      workflows.runs().find((r) => {
        const own = [r.next.local?.requestId, r.next.open?.requestId];
        return (
          own.includes(id) ||
          (!r.dismissed && openedByHand(r, projects.assignment(r.id), [sent]))
        );
      });
  const found = run && reportersOf(stores, run).find((r) => r.id === id);
  if (!found) return;
  const code = projects.assignment(run.id);
  const record =
    launch ??
    (found.step === "commit"
      ? committingOf(run, projects)
      : run.next.open
        ? openingOf(run, projects)
        : code && askedIn(code, sent!));
  const { by: botId, step, use: profile } = found;
  return record && { run, record, profile, step, botId };
}

// Adds to a prompt how to send the report, just before the start. So no record has it, and the
// owner did not approve it with the prompt.
export function giveReport(
  stores: Pick<Stores, "checks" | "local" | "workflows">,
  address: string,
  prompt: string,
  {
    profile,
    requestId,
    runId,
    way = "alone",
    work,
  }: {
    // The launch or the message that the report is about.
    requestId: string;
    runId: string;
    profile: ProfileId;
    way?: ReportWay;
    // What the first agent works on, whose workflow has no record yet.
    work?: Pick<Run, "cleanup" | "lessons" | "repair">;
  },
) {
  const run = stores.workflows.run(runId);
  const parts = partsAsked(prompt, run, requestId);
  const rules = reportRules(
    ...([way, profile, parts] as const),
    listOf(stores, run ?? { ...work, id: runId }),
  );
  // Its prompt has its key already.
  if (way !== "alone")
    return giveKey(stores, address, requestId, prompt, runId) + "\n" + rules;
  // It sent one before it was blocked.
  if (stores.local.reportDigest(requestId)) return prompt;
  return prompt + "\n" + giveKey(stores, address, requestId, rules, runId);
}

// Every row of the reports of a workflow, for the page and for the final check.
export const rowsOf = (
  stores: Known,
  run: Run,
  reports: Parameters<typeof reportRows>[1],
) => reportRows(run, reports, reportersOf(stores, run));

// How many commits after a report the final check gets, with their titles.
const mostCommits = 20;

// What the bots of a workflow say that they checked, for the Chief of Staff. `describeProof`
// has their criteria. `head` is the
// commit that it looks at.
export async function describeReports(
  ducky: Pick<Context, "bots" | "local" | "projects" | "services">,
  run: Run,
  project: DuckyProject,
  head: string | undefined,
) {
  const reports = ducky.local.reports(run.id);
  const root = rootOfWork(ducky.projects, project, run.id);
  const listAfter = async (commit: string) => {
    if (!head) return { commitsAfter: "unread" as const };
    if (commit === head) return { commitsAfter: [] };
    try {
      const { git } = ducky.services;
      const found = await git.commitsBetween(root, commit, head);
      const more = found.length - mostCommits;
      return {
        commitsAfter: found.slice(0, mostCommits),
        ...(more > 0 && { olderCommitsNotListed: more }),
      };
    } catch {
      return { commitsAfter: "unread" as const };
    }
  };
  // Most reports are about the same commits.
  const lists = new Map<string, ReturnType<typeof listAfter>>();
  const commitsAfter = (commit: string) => {
    const list = lists.get(commit) ?? listAfter(commit);
    lists.set(commit, list);
    return list;
  };
  return Promise.all(
    rowsOf(ducky, run, reports).map(async ({ by, id, use }) => {
      const found = reports.find((r) => r.id === id);
      const who = { bot: nameIn(ducky, by), does: profileOf(use).use };
      if (!found) return { ...who, report: "No report" as const };
      const { bugs, checked, commit, findings, goals } = found;
      const { followed, notChecked, notFollowed } = found;
      const { parts, principles, said } = found;
      const tests = found.tests && reportLabel(found);
      return {
        ...who,
        report: {
          ...{ commit, ofThisCommit: head && commit === head },
          ...(await commitsAfter(commit)),
          ...{ checked, notChecked, findings, said, tests, bugs },
          ...{ parts, principles, goals, followed, notFollowed },
        },
      };
    }),
  );
}

// The reviewers that this work goes without, who decided it and why.
export const describeSkipped = (stores: Pick<Stores, "bots">, run: Run) => {
  const left = leftOut(run);
  return (run.next.review ?? []).flatMap(({ bot, profile, requestId }) => {
    const why = left.get(requestId) ?? run.skipped?.reasons[requestId];
    return why
      ? [
          {
            ...{ bot: nameIn(stores, bot?.id), does: profileOf(profile).use },
            why,
            by: left.has(requestId)
              ? "the Chief of Staff"
              : "a rule of the project",
          },
        ]
      : [];
  });
};

// Whom the final check can still ask for a proof. After a failed CI, the work goes back.
export const describeAsks = (
  stores: Pick<Stores, "bots">,
  run: Run,
  ci: PR["ci"],
): { left: number; reviewers: { id: string }[] } | undefined => {
  const left = reviewAsks - timesAsked(run);
  if (left <= 0 || ci === "failed") return;
  const { checks, next } = run;
  const out = leftOut(run);
  // One that the Chief of Staff left out gives one proof at most.
  const reviewers = next.review?.filter(
    ({ requestId: id }) =>
      !out.has(id) || !checks?.some((c) => c.answer?.reviewer === id),
  );
  return {
    left,
    reviewers: (reviewers ?? []).map(({ bot, profile, requestId }) => ({
      ...{ id: requestId, bot: nameIn(stores, bot?.id) },
      does: profileOf(profile).use,
    })),
  };
};

export const howToReport = (
  stores: Pick<Stores, "local">,
  { profile, record, run }: Work,
) => ({
  send: `POST ${reviewPath} once, as JSON.`,
  report: reportFormat("alone", profile, record.parts),
  rules: reportLimits(profile, record.parts, listOf(stores, run)),
});

// The words of a text that can be the name of a file, without a line.
export const pathsIn = (texts: string[]) =>
  texts
    .flatMap((text) => text.split(/[\s`'"“”(),;]+/u))
    .map(withoutLine)
    .filter(
      (word) =>
        /^[\w@.[\]+-]+(\/[\w@.[\]+-]+)*$/u.test(word) &&
        /[./]/u.test(word) &&
        !/(^|\/)\.\.?(\/|$)/u.test(word),
    );

// The bugs of a check of the tests. A proof that the final check asks for can need none, but
// those that it had no time for still count.
const bugsOf = ({ profile, step }: Work, { bugs }: SentReport) =>
  checksTests(profile) &&
  (step !== "final" || bugs?.tried.length || bugs?.notTried)
    ? bugs
    : undefined;

// Why Ducky does not take this report. `titles` are those that it cannot have.
export async function problemsIn(
  ducky: Context,
  work: Work,
  project: DuckyProject,
  report: SentReport,
  titles: HiddenTitle[],
  way: ReportWay,
): Promise<Problem[]> {
  const { profile, record, step } = work;
  const reviews = canPost(profile);
  const bugs = bugsOf(work, report);
  const { checked, commit, criteria = [], findings, notChecked } = report;
  const { goals = [], parts, principles = [] } = report;
  const { followed = [], notFollowed = [] } = report;
  const said = Array.isArray(findings) ? findings : [];
  const texts = [
    ...checked.flatMap(({ how, result, what }, i) =>
      Object.entries({ what, how, result }).map(([name, text]) => ({
        ...{ at: `report.checked.${i}.${name}`, text },
      })),
    ),
    ...notChecked.flatMap(({ what, why }, i) =>
      Object.entries({ what, why }).map(([name, text]) => ({
        ...{ at: `report.notChecked.${i}.${name}`, text },
      })),
    ),
    ...criteria.flatMap(({ about, proof }, i) =>
      [
        ["about", about],
        ...(proof
          ? textsOfProof(proof).map(([name, text]) => ["proof." + name, text])
          : []),
      ].map(([name, text]) => ({
        ...{ at: `report.criteria.${i}.${name}`, text },
      })),
    ),
    ...(bugs?.tried ?? []).flatMap(({ about, caughtBy = "" }, i) =>
      Object.entries({ about, caughtBy }).map(([name, text]) => ({
        ...{ at: `report.bugs.tried.${i}.${name}`, text },
      })),
    ),
    ...(parts ?? []).map(({ checked: text }, i) => ({
      ...{ at: `report.parts.${i}.checked`, text },
    })),
    ...principles.map((text, i) => ({ at: `report.principles.${i}`, text })),
    ...followed.map(({ name: text }, i) => ({
      ...{ at: `report.followed.${i}.name`, text },
    })),
    ...notFollowed.flatMap(({ rule, why }, i) =>
      Object.entries({ rule, why }).map(([name, text]) => ({
        ...{ at: `report.notFollowed.${i}.${name}`, text },
      })),
    ),
    ...goals.flatMap(({ goal, unit, why = "" }, i) =>
      Object.entries({ goal, unit, why }).map(([name, text]) => ({
        ...{ at: `report.goals.${i}.${name}`, text },
      })),
    ),
    ...said.flatMap(({ about, proof }, i) =>
      Object.entries({
        about,
        ...(proof && { "proof.how": proof.how, "proof.result": proof.result }),
      }).map(([name, text]) => ({
        ...{ at: `report.findings.${i}.${name}`, text },
      })),
    ),
  ];
  const files = await filesAt(
    ...([ducky, rooted(ducky.projects, project, record.requestId)] as const),
    commit,
    pathsIn(texts.map((t) => t.text)),
  );
  const list = listOf(ducky, work.run);
  return [
    ...(reviews && commit !== record.revision
      ? [
          {
            at: "report.commit",
            problem: `This review is about the commit ${record.revision}.`,
          },
        ]
      : []),
    ...(reviews && way === "alone" && findings === undefined
      ? [
          {
            at: "report.findings",
            problem:
              "Give each finding that you want to post, or an empty list.",
          },
        ]
      : []),
    ...(typeof findings === "number" && way === "alone" && record.kinds
      ? [
          {
            at: "report.findings",
            problem:
              "Give a list with each finding, and not only their number.",
          },
        ]
      : []),
    ...said.flatMap((finding, i) => [
      ...(said.findIndex((s) => s.number === finding.number) < i
        ? [
            {
              at: `report.findings.${i}.number`,
              problem: "Another finding has this number.",
            },
          ]
        : []),
      ...problemsOfFinding(finding, true).map(({ at, problem }) => ({
        ...{ at: `report.findings.${i}.${at}`, problem },
      })),
    ]),
    // The findings of a review in Ducky are beside its report, and checked there.
    ...problemsOfParts(
      way === "alone" ? said : [],
      parts ?? [],
      record.parts,
    ).map(({ at, problem }) => ({ at: "report." + at, problem })),
    ...(testsProduct(profile) && !criteria.length
      ? [
          {
            at: "report.criteria",
            problem: "Give one line for each success criterion.",
          },
        ]
      : []),
    ...problemsOfProof(report, list.fixed).map(({ at, problem }) => ({
      at: "report." + at,
      problem,
    })),
    ...(linesFor(criteria, list, list.fixed).some((line) => line > mostLines)
      ? [
          {
            at: "report.criteria",
            problem: `The list of this task has at most ${mostLines} criteria, and these are too many new ones. Copy the words of those that it has, and leave out the others.`,
          },
        ]
      : []),
    ...(checksTests(profile) && step !== "final" && !bugs
      ? [
          {
            at: "report.bugs",
            problem:
              "Give each bug that you added, or an empty list if there was none.",
          },
        ]
      : []),
    // It must never look as if there was nothing to do.
    ...(bugs &&
    !bugs.tried.length &&
    !bugs.nothingToBreak === !notChecked.length
      ? [
          {
            at: "report.bugs",
            problem:
              "Without a bug, either say in `notChecked` why the tests could not be checked, or add `nothingToBreak`.",
          },
        ]
      : []),
    ...texts.flatMap(({ at, text }) => {
      const leak = leakOf(text, files, titles);
      return leak ? [{ at, problem: `It has ${leak}. Leave that out.` }] : [];
    }),
  ];
}

// The report as Ducky keeps it. `list` has the criteria at this moment, so nothing can wait
// between both. `found` is the number of findings that it got itself.
export function toReport(
  id: string,
  work: Work,
  sent: SentReport,
  list: KnownList,
  found?: number,
): LocalReport {
  const { botId, profile, run } = work;
  const { bugs: _, criteria, findings, ...report } = sent;
  const said = Array.isArray(findings) ? findings : undefined;
  const bugs = bugsOf(work, sent);
  return {
    ...{ id, runId: run.id, botId, profile },
    // A list of a final check has only what came before it.
    at: laterThan(list.last?.at),
    ...{ ...report, criteria },
    ...(criteria && {
      told: toldOf(criteria, linesFor(criteria, list, list.fixed)),
    }),
    state: reportState({ ...report, bugs, criteria }),
    ...(bugs && { tests: countBugs(bugs), bugs: bugs.tried }),
    ...(canPost(profile) && {
      findings: found ?? said?.length ?? (findings as number | undefined),
      said,
    }),
  };
}

export async function describeReport(
  ducky: Context,
  { requestId }: ReviewKey,
): Promise<Answer> {
  const work = workOf(ducky, requestId);
  if (
    !work ||
    ducky.local.reportDigest(requestId) ||
    !(await isAlive(ducky, work.record))
  )
    return over();
  const { profile, record } = work;
  return ok(
    withoutAddresses({
      readAt: new Date().toISOString(),
      commit: canPost(profile) ? record.revision : undefined,
      how: howToReport(ducky, work),
      only: `This key takes one report at ${reviewPath}, and opens nothing else.`,
    }),
  );
}

export async function receiveReport(
  ducky: Context,
  { requestId }: ReviewKey,
  value: SentReport,
): Promise<Answer> {
  const digest = hashOf(JSON.stringify(value));
  const known = () => repeated(ducky.local.reportDigest(requestId), digest);
  const before = known();
  if (before) return before;
  const work = workOf(ducky, requestId);
  const project = ducky.projects
    .list()
    .find((p) => p.id === work?.run.projectId);
  if (!work || !project || !(await isAlive(ducky, work.record))) return over();
  const titles = await titlesFor(ducky, project).catch(() => undefined);
  if (!titles) return uncheckedTitles(project);
  const problems = await problemsIn(
    ...([ducky, work, project, value, titles, "alone"] as const),
  );
  if (problems.length)
    return incorrect(
      "Ducky did not take this report. Correct it and send it again.",
      ...([problems, howToReport(ducky, work)] as const),
    );
  // Something can have happened while the tools answered.
  const meanwhile = known();
  if (meanwhile) return meanwhile;
  ducky.local.addReport(
    toReport(requestId, work, value, listOf(ducky, work.run)),
    digest,
  );
  return ok();
}

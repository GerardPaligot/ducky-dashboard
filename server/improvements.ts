// The improvements that a project does not correct by itself: which ones a review has on the
// code service, the click of the owner that sends some to the author, and that correction.
import { randomUUID } from "node:crypto";
import { checkBlanks } from "../shared/final.ts";
import { openThreads, type Findings } from "../shared/findings.ts";
import {
  fixOf,
  improvementText,
  isHeld,
  isImproving,
  lastImproved,
  resultKey,
  toReadIn,
} from "../shared/improvements.ts";
import { type FindingKind } from "../shared/schema/finding-kinds.ts";
import { type LocalFinding } from "../shared/schema/local.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { resumedState, unresolved } from "../shared/workflows-runs.ts";
import { improvementStep } from "../shared/workflows-steps.ts";
import { authorWorks } from "./final.ts";
import { ok, refuse } from "./route.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { isAtWork, noCode, stop, wait } from "./turns.ts";
import { type Starts } from "./workflows-starts.ts";
import { changed } from "./workflows-states.ts";
import {
  type Decision,
  type Facts,
  type Found,
  type Next,
  type Pull,
  type Round,
} from "./workflows-types.ts";

// What a workflow has to know of the findings on the code service.
export function foundIn(
  { corrects, improved = [], next }: Run,
  found: Findings,
  reviewed = "",
): Found {
  const { inText = [], texts = [], threads } = found;
  const reviewers = new Set(next.review?.map((r) => r.requestId));
  const sent = new Set(improved.flatMap((i) => i.findings));
  // Nobody is asked to correct it before the owner wants it.
  const keyOf = (text: (typeof texts)[number]) =>
    corrects === "bugs" &&
    text.kind === "improvement" &&
    reviewers.has(text.launch ?? "")
      ? resultKey(text)
      : undefined;
  const keys = new Set(texts.flatMap((text) => keyOf(text) ?? []));
  const open = openThreads(found);
  const fixed = (kind: FindingKind) =>
    threads.filter((t) => t.fix && t.kind === kind).length;
  return {
    head: found.head,
    open: open.map((t) => t.id),
    unresolved: unresolved(found),
    answered: open.some((t) => t.answered),
    inText:
      corrects === "bugs"
        ? texts.some((text) => text.commit === reviewed && !keyOf(text))
        : inText.includes(reviewed),
    toRead: [...keys].filter((key) => !sent.has(key)),
    fixedKinds: {
      ...{ bug: fixed("bug"), test: fixed("test") },
      improvement: fixed("improvement"),
    },
  };
}

// When the owner last sent improvements, on the code service or in Ducky.
export const lastAsked = (
  { improved = [] }: Pick<Run, "improved">,
  findings: LocalFinding[] = [],
) =>
  Math.max(
    0,
    ...improved.map((i) => Date.parse(i.at)),
    ...findings.flatMap((f) => (f.askedAt ? Date.parse(f.askedAt) : [])),
  );

// The correction on the code service. `follow` says what comes after its agent started.
export function followImproved(
  { pull, turns: { code, fix } }: Facts,
  follow: () => Decision,
): Decision {
  const step = "fix";
  if (fix.kind !== "none") return follow();
  if (!pull || pull === "unread") return wait(step, noCode);
  if (code.kind === "working") return wait(step, authorWorks(code));
  return { kind: "start", step, pull, findings: [] };
}

// Ends the correction, once its agent did. The steps can end with a result before it starts,
// while a final check still works.
export function improvedOnce(
  run: Run,
  { turns: { fix } }: Facts,
): Pick<Run, "improved"> | undefined {
  if (!isImproving(run) || fix.kind === "none" || isAtWork(fix)) return;
  return {
    improved: [
      ...run.improved!.slice(0, -1),
      { ...lastImproved(run)!, done: true },
    ],
  };
}

// The owner resumes a workflow that stopped at a correction.
export const resumeImproved = (run: Run): Pick<Run, "improved"> | undefined =>
  isImproving(run) && run.state.kind === "stopped" && run.state.step === "fix"
    ? {
        improved: [
          ...run.improved!.slice(0, -1),
          { ...lastImproved(run)!, resumed: true },
        ],
      }
    : undefined;

// After Resume, a correction that failed or could not start is over, because the work was
// ready before it. Its improvements are to read again, so the owner can send them again.
export function giveBack(
  run: Run,
  { project, turns: { fix } }: Facts,
): Pick<Run, "improved"> | undefined {
  const last = lastImproved(run);
  // Without its project, nothing is known about its agent.
  if (project || !last?.resumed || last.done) return;
  if (fix.kind !== "none" && !(fix.kind === "lost" && !fix.hidden)) return;
  return {
    improved: [
      ...run.improved!.slice(0, -1),
      { ...last, findings: [], done: true },
    ],
  };
}

// Whether somebody corrected something, and not only improvements that came back.
export const wasCorrected = ({ done, improved }: Run) =>
  !improved ||
  !!done?.includes("fix") ||
  improved.some((i) => i.findings.length);

const textOf = ({ local }: Pick<Stores, "local">, run: Run) =>
  improvementText(lastImproved(run)!.findings, local.reports(run.id));

// The prompt of the agent that corrects them, but for the blanks of a step.
export const improvedPrompt = (
  stores: Pick<Stores, "local">,
  services: Pick<Services, "writtenTasks">,
  run: Run,
  project: DuckyProject,
  { into }: Pull,
) =>
  improvementStep(
    ...([run, project, into, services.writtenTasks(run.taskId)] as const),
  ).prompt.replaceAll(checkBlanks.missing, () => textOf(stores, run));

const notNow = "You can send it when the current step ends.";

export function createImprovements(
  services: Services,
  stores: Stores,
  { reporting, startStep }: Pick<Starts, "reporting" | "startStep">,
) {
  const { local, projects, workflows } = stores;

  // The owner sends these to the author.
  async function ask(id: string, findings: string[]) {
    const run = workflows.run(id)!;
    const { dismissed, late, next, result, state } = run;
    if (dismissed || state.kind === "stopped") return changed();
    if (!next.fix)
      return refuse(409, "Nobody corrects the findings in this project.");
    if (next.local) {
      const held = local.findings(id).filter(isHeld);
      if (findings.some((f) => !held.some((h) => h.id === f))) return changed();
      local.ask(findings);
      workflows.change(id, { seen: undefined });
      return ok();
    }
    const left = toReadIn(run);
    if (isImproving(run) || late || !result) return refuse(409, notNow);
    if (findings.some((f) => !left.includes(f))) return changed();
    workflows.change(id, {
      improved: [
        ...(run.improved ?? []),
        {
          ...{ requestId: randomUUID(), at: new Date().toISOString() },
          findings,
        },
      ],
      ...{ state: resumedState("fix"), seen: undefined },
    });
    return ok();
  }

  function start(
    { catalog, checkedAt, facts, run }: Round,
    pull: Pull,
  ): Promise<Next> {
    const project = projects.list().find((p) => p.id === run.projectId);
    if (!project)
      return Promise.resolve(stop("fix", "Its project is not in Ducky."));
    const requestId = fixOf(run)!;
    const tasks = services.writtenTasks(run.taskId);
    const step = improvementStep(run, project, pull.into, tasks);
    return startStep(
      run,
      { kind: "start", step: "fix", pull, findings: [] },
      { ...step, requestId },
      ...([facts.branch!, catalog, checkedAt, undefined] as const),
      (prompt) =>
        reporting(
          ...([run.id, requestId] as const),
          prompt.replaceAll(checkBlanks.missing, () => textOf(stores, run)),
          step.profile,
        ),
    );
  }
  return { ask, start };
}

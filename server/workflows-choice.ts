// Which reviewers a task needs: the rules of the project first, then the Chief of Staff
// between the reviewers that are left. Every failure starts all of them.
import { randomUUID } from "node:crypto";
import {
  answersWithin,
  byOwner,
  choicePrompt,
  leftBy,
  leftOut,
  mostFiles,
  needsGuardian,
  newFiles,
  openChoice,
  ruledOut,
  whyAll,
  type ChoiceFailure,
} from "../shared/reviewer-choice.ts";
import { isImproving } from "../shared/improvements.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type ReviewerChoice } from "../shared/schema/reviewer-choice.ts";
import { type ChangedFile } from "../shared/schema/rules.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { reviewsSecurity } from "../shared/security.ts";
import { giveDesign } from "./approved.ts";
import { chiefFor } from "./blocks.ts";
import { hashOf, newKey } from "./leads.ts";
import { ownChange, ownWork } from "./own-changes.ts";
import { type Services } from "./services.ts";
import { heardBy, toTalk } from "./slots-launchers.ts";
import { type Stores } from "./storage/index.ts";
import { type createTalking } from "./talking.ts";
import { isAtWork, isStarted, noCode, wait } from "./turns.ts";
import { type Turns } from "./workflows-agents.ts";
import { type Starts } from "./workflows-starts.ts";
import { type Next, type Pull, type Round } from "./workflows-types.ts";
import { rooted, rootOfWork } from "./located.ts";

// The files of a commit, absent when the list is missing or incomplete. Or what the
// workflow waits for, such as another commit.
type Listed = { files?: ChangedFile[] } | { next: Next };

// The commit that the reviewers read, and its pull request if it has one.
type Work = Pick<Pull, "head"> & Partial<Pick<Pull, "number">>;

// The reasons of the Chief of Staff and those of the rules.
type Settled = { left: Record<string, string>; ruled: Record<string, string> };

// What the record of the message has. The agent gets the text just before the start.
const storedPrompt = "Which reviewers this task needs.";

const looking = "The Chief of Staff looks at the new files.";

export function createChoice(
  services: Pick<
    Services,
    "git" | "limits" | "readChangedFiles" | "readMergeFacts"
  >,
  stores: Stores,
  {
    address,
    launchFor,
    start,
    talking,
    turnOf,
  }: {
    address: () => string;
    talking: Pick<ReturnType<typeof createTalking>, "message" | "ready">;
  } & Pick<Starts, "launchFor" | "start"> &
    Pick<Turns, "turnOf">,
) {
  const { git } = services;
  const { bots, checks, designs, projects, workflows } = stores;

  // The last commit that nobody has to be asked about, for each workflow. Without it, a
  // task that waits for its final check would read the same files again and again.
  const looked = new Map<string, string>();

  const isOpen = (runId: string, { id }: ReviewerChoice) => {
    const run = workflows.run(runId);
    return !!run && openChoice(run)?.id === id;
  };

  // All that it asked about were left out before, so it is about a later commit.
  const isLater = (run: Run, about: string[]) => {
    const left = leftBy(run);
    return about.every((id) => left[id]);
  };

  // The question, with a new key for each start. Only its hash is kept.
  async function textOf(run: Run, choice: ReviewerChoice, branch: string) {
    const project = rooted(
      projects,
      projects.list().find((p) => p.id === run.projectId)!,
      run.id,
    );
    const { approved, how } = await giveDesign(
      ...([git, { designs, projects }, project] as const),
      { branch, isCrossRepository: false },
    );
    const key = newKey();
    checks.saveKey(choice.id, hashOf(key));
    return choicePrompt({
      ...{ commit: choice.commit, files: choice.files ?? [] },
      reviewers: (run.next.review ?? []).filter((r) =>
        choice.about.includes(r.requestId),
      ),
      ...{ bots: bots.list(), design: approved && how, taskId: run.taskId },
      ...{ address: address(), key },
    });
  }

  // Sends the question to the conversation of the task.
  async function ask(
    { catalog, checkedAt, facts, run }: Round,
    choice: ReviewerChoice,
    step: "review" | "final",
  ): Promise<Next> {
    const off = () =>
      isOpen(run.id, choice)
        ? undefined
        : "This workflow changed. Ducky checks it again.";
    const to = await talking.ready(
      ...([run, step, off, catalog, checkedAt] as const),
    );
    if ("next" in to) return to.next;
    const chief = chiefFor(stores, run);
    if (!chief) return wait(step);
    const request: LaunchRequest = {
      ...{ requestId: choice.id, projectId: run.projectId, taskId: run.taskId },
      ...{ profile: "block-checker", ...chief.settings, ...toTalk(to) },
      bot: { id: chief.id, instructions: chief.instructions },
      ...{ includeRelated: false, instructions: "" },
    };
    return start(
      run,
      {
        ...{ step, off, requestId: choice.id, agentId: to.agentId, talk: true },
        orchestrator: request.orchestrator,
        launcher: heardBy(to, projects),
        hold: (note) => wait(step, note),
        wasStarted: () => !!projects.assignment(choice.id),
        begin: (gate) =>
          launchFor(
            catalog,
            { ...request, prompt: storedPrompt },
            {
              ...{ gate, workflow: run.id, asks: "reviewers" },
              blocked: { title: run.title },
              fill: async () =>
                talking.message(
                  ...([run.id, choice.id, "reviewers"] as const),
                  await textOf(run, choice, facts.branch ?? ""),
                ),
            },
          ),
      },
      catalog,
      checkedAt,
    );
  }

  // What an open question waits for. Undefined once it has an answer, or gets none.
  async function follow(
    round: Round,
    choice: ReviewerChoice,
    step: "review" | "final",
  ): Promise<Next | undefined> {
    const { id: runId } = round.run;
    // The answer can come at any time. Then nothing below changes it.
    const reread = () => {
      round.run = workflows.run(runId)!;
      return isOpen(runId, choice);
    };
    const fail = (failure: ChoiceFailure) => {
      const later = isLater(round.run, choice.about);
      workflows.failChoice(runId, choice.id, whyAll(failure, later));
      // Only a workflow that the owner stopped meanwhile still has it.
      return reread() ? wait(step) : undefined;
    };
    const isOver = (since: string) =>
      Date.now() - Date.parse(since) >= answersWithin;
    if (round.run.restored) return fail("restored");
    if (!chiefFor(stores, round.run)) return fail("gone");
    const launched = projects.assignment(choice.id);
    if (launched) {
      const turn = await turnOf(launched, round.catalog);
      if (!reread()) return;
      if (!isAtWork(turn)) return fail("ended");
      return isOver(launched.createdAt) ? fail("silent") : wait(step);
    }
    if (choice.since && isOver(choice.since)) return fail("unasked");
    const next = await ask(round, choice, step);
    if (!reread()) return;
    if (projects.assignment(choice.id)) return wait(step);
    if (next.kind === "stopped") return fail("unasked");
    // The reviewers could not start either, so this time does not count.
    const isFull = next.kind === "waiting" && !!next.queue?.by;
    if (isFull ? choice.since : !choice.since)
      workflows.clockChoice(
        ...([runId, choice.id] as const),
        isFull ? undefined : new Date().toISOString(),
      );
    reread();
    return next;
  }

  // Which files this commit changes. Without an answer about every file, nobody can say
  // which reviewers it needs. A pull request also says when it has another commit now.
  async function read(run: Run, { head, number }: Work): Promise<Listed> {
    const project = projects.list().find((p) => p.id === run.projectId)!;
    const { repository } = project;
    try {
      if (run.next.local) {
        const work = ownWork(run, head!);
        const root = rootOfWork(projects, project, run.id);
        return { files: (await ownChange(git, root, work)).files };
      }
      const files = await services.readChangedFiles(repository, number!);
      // Read last, so that the files are not from a commit before this one.
      const facts = await services.readMergeFacts(repository, number!);
      if (facts.head !== head)
        return {
          next: wait(
            "review",
            services.limits.held()
              ? noCode
              : "The pull request changed. Ducky checks it again.",
          ),
        };
      return files.length === facts.files ? { files } : {};
    } catch {
      return !run.next.local && services.limits.held()
        ? { next: wait("review", noCode) }
        : {};
    }
  }

  // Why these files are in no question. `follow` has the other reasons.
  function whyNot(files?: ChangedFile[]): ChoiceFailure | undefined {
    if (!files?.length) return "unread";
    return files.length > mostFiles ? "long" : undefined;
  }

  // Follows the question that waits, or asks one if this commit needs it.
  async function settle(
    round: Round,
    work: Work,
    step: "review" | "final",
  ): Promise<{ next: Next } | Settled> {
    const commit = work.head!;
    const { id: runId } = round.run;
    const refresh = () => (round.run = workflows.run(runId)!);
    const open = openChoice(round.run);
    if (open) {
      const next = await follow(round, open, step);
      if (next) return { next };
    }
    const last = round.run.choices?.at(-1);
    const listed = last?.commit === commit ? last : await read(round.run, work);
    if ("next" in listed) return { next: listed.next };
    const { files } = listed;
    const reviewers = (round.run.next.review ?? []).filter(
      (r) => !projects.assignment(r.requestId),
    );
    // The rules decide only once. After the first start, their reasons are on the run.
    const first = reviewers.length === round.run.next.review?.length;
    const ruled = ruledOut(round.run.rules, files);
    const isGuarded = needsGuardian(files);
    const isNew = newFiles(round.run, files);
    const before = leftBy(round.run);
    const guardians = reviewers
      .filter((r) => reviewsSecurity(r.profile) && before[r.requestId])
      .map((r) => r.requestId);
    if (isGuarded && guardians.length) {
      const kept = [...(round.run.kept ?? []), ...guardians];
      workflows.change(runId, { kept });
      refresh();
    }
    const { choices = [], kept = [] } = round.run;
    const left = leftBy(round.run);
    const now = leftOut(round.run);
    const about = reviewers
      .filter(({ profile, requestId: id }) => {
        if (kept.includes(id) || (isGuarded && reviewsSecurity(profile)))
          return false;
        if (!first) return isNew && !!now.get(id);
        if (ruled[id]) return false;
        return left[id] ? isNew : !choices.some((c) => c.about.includes(id));
      })
      .map((r) => r.requestId);
    if (!about.length) return { left, ruled };
    const failure = whyNot(files);
    const choice: ReviewerChoice = {
      ...{ id: randomUUID(), at: new Date().toISOString() },
      ...{ commit, files, about },
      ...(failure && { failed: whyAll(failure, isLater(round.run, about)) }),
    };
    // Before anything is sent, so that a crash cannot send another one.
    workflows.addChoice(runId, choice);
    refresh();
    const next = openChoice(round.run) && (await follow(round, choice, step));
    return next ? { next } : { left: leftBy(round.run), ruled };
  }

  // Closes the question about the first reviewers when the owner started a review instead.
  function dropChoice(round: Round) {
    const { facts, run } = round;
    const open = openChoice(run);
    // With somebody left out before, the question still decides who comes back.
    if (!open || leftOut(run).size || !facts.reviews.some(isStarted)) return;
    workflows.failChoice(run.id, open.id, byOwner);
    round.run = workflows.run(run.id)!;
  }

  // Before the first reviewer starts, stores who does not. Undefined once they can start.
  async function chooseFirst(
    round: Round,
    work: Work,
  ): Promise<Next | undefined> {
    const { chooses, id, rules, skipped } = round.run;
    const commit = work.head!;
    if (
      (chooses !== "lead" && !Object.keys(rules ?? {}).length) ||
      round.facts.reviews.some(isStarted) ||
      skipped?.commit === commit
    )
      return;
    let reasons: Record<string, string>;
    if (chooses === "lead") {
      const settled = await settle(round, work, "review");
      if ("next" in settled) return settled.next;
      reasons = { ...settled.left, ...settled.ruled };
    } else {
      const listed = await read(round.run, work);
      if ("next" in listed) return listed.next;
      reasons = ruledOut(rules, listed.files);
    }
    const { anyway } = skipped ?? {};
    // Before the first start, so that a crash cannot change the answer.
    workflows.change(id, { skipped: { commit, reasons, anyway } });
    round.run = workflows.run(id)!;
  }

  // Before the work is finished: whom a later commit needs after all, or what the workflow
  // waits for. Undefined when it can go on.
  async function chooseAgain(
    round: Round,
    work: Work,
  ): Promise<{ next: Next } | { back: string[] } | undefined> {
    const { id, next, state } = round.run;
    const out = leftOut(round.run);
    if (!out.size) return;
    const step = next.final ? "final" : "review";
    // An answer that came since the last check, or before a crash.
    const isKnown = looked.get(id) === work.head && !openChoice(round.run);
    if (!isKnown) {
      // A question belongs to a workflow that waits. A correction of improvements also ends
      // with this, before a late reviewer starts.
      if (state.kind !== "waiting" || isImproving(round.run)) {
        round.change(wait(step, looking));
        round.run = workflows.run(id)!;
      }
      const settled = await settle(round, work, step);
      if ("next" in settled) {
        const { next } = settled;
        return {
          next:
            next.kind !== "waiting"
              ? next
              : { ...next, step, note: next.note ?? looking },
        };
      }
      looked.set(id, work.head!);
    }
    const back = [...leftOut(round.run)].flatMap(([id, reason]) =>
      reason ? [] : id,
    );
    return back.length ? { back } : undefined;
  }

  return { chooseAgain, chooseFirst, dropChoice };
}

export type Choices = ReturnType<typeof createChoice>;

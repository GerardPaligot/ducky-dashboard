import { pausedReason, resumedAt } from "../shared/services.ts";
import { fixOf, isImproving, lastImproved } from "../shared/improvements.ts";
import { blockState, openBlock } from "../shared/blocked.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Run, type StepId } from "../shared/schema/workflows.ts";
import { foundIn, lastAsked } from "./improvements.ts";
import { reviewersOfRun } from "../shared/workflows-runs.ts";
import { whyNotAgain, whyOwner } from "./blocks.ts";
import { type EarlyReader } from "./early-updates.ts";
import { accessTo } from "./linked.ts";
import { rootOfWork, whereOf } from "./located.ts";
import { heard, worksInFolder } from "./local.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { goOf } from "./returns.ts";
import { type Services } from "./services.ts";
import { type Read, type ShownWork } from "./shown-work.ts";
import { committingOf, openingOf } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { hasEnded, hasFailed } from "./turns.ts";
import { type Turns } from "./workflows-agents.ts";
import { type Conflicts } from "./workflows-conflicts.ts";
import { type Final } from "./workflows-final.ts";
import { type Here } from "./workflows-here.ts";
import { type Pulls } from "./workflows-pulls.ts";
import { type Reviews } from "./workflows-reviews.ts";
import { type Facts, type Turn } from "./workflows-types.ts";

// Everything that one check of a workflow has to know.
export function createFacts(
  services: Services,
  stores: Stores,
  turnOf: Turns["turnOf"],
  pulls: Pulls,
  conflicts: Conflicts,
  { hereOf, localFacts }: Pick<Here, "hereOf" | "localFacts">,
  reviewing: Reviews,
  { factsOf }: Pick<Final, "factsOf">,
  { lastSent }: Pick<EarlyReader, "lastSent">,
  shown: Pick<ShownWork, "seek">,
) {
  const { projects } = stores;
  const { branchesFor, readPull, workOf } = pulls;
  const { byHand, fixesOf, isMended } = conflicts;
  const { addOwnSteps, changesOf, reviewerOf, sentTo } = reviewing;

  async function readFacts(run: Run, catalog: Catalog): Promise<Facts> {
    const read: Read = { records: {}, reviewers: new Map() };
    const facts = await collect(run, catalog, read);
    const { sourceId, repository } =
      projects.list().find((p) => p.id === run.projectId) ?? {};
    // Without its project, nothing was read.
    if (sourceId && !facts.project)
      await shown.seek(run, facts, catalog, read, {
        repository: repository!,
        root: rootOfWork(projects, { sourceId }, run.id),
      });
    return facts;
  }

  async function collect(
    run: Run,
    catalog: Catalog,
    read: Read,
  ): Promise<Facts> {
    const { next, result, settled = 0 } = run;
    const none: Turn = { kind: "none" };
    const linked = projects.list().find((p) => p.id === run.projectId);
    const now = Date.now();
    const facts: Facts = {
      now,
      // Also when its project does not answer.
      asked: lastAsked(run, next.local && stores.local.findings(run.id)),
      resumed:
        linked &&
        (pausedReason(linked, "code", "tasks") ? now : resumedAt(linked)),
      turns: {
        ...{ code: none, open: none, fix: none, final: none, conflicts: none },
      },
      reviews: [],
    };
    const { turns } = facts;
    const access = accessTo(
      ...([projects, catalog, run.projectId, undefined] as const),
      whereOf(projects, run.id),
    );
    if (access.kind !== "ready") return { ...facts, project: access };
    const { project } = access;
    const of = (step?: { requestId: string }) =>
      step && projects.assignment(step.requestId);
    const reviewers = reviewersOfRun(run);
    const improved = lastImproved(run);
    const improving = isImproving(run);
    const fixId = fixOf(run);
    const fix = fixId ? projects.assignment(fixId) : undefined;
    const turn = (step: StepId, record?: Assignment) =>
      turnOf(record, catalog, run.done?.includes(step));
    // Older runs had only one reviewer.
    const wasReviewed = (requestId: string) =>
      run.done?.includes("review") || run.reviews?.[requestId]?.end === "done";
    // The last message to a reviewer that was blocked, once it went out.
    const repliedTo = (launch: string) => {
      const sent = run.blocks
        ?.filter((b) => b.step === "review" && b.launch === launch)
        .flatMap((b) => b.events)
        .findLast((e) => e.kind === "sent");
      return sent && projects.assignment(sent.requestId) && sent.requestId;
    };
    // After a new version of its design, what its agent does then is the turn of the code.
    const go = goOf(stores, run);
    const author = go && !next.local ? undefined : projects.assignment(run.id);
    const code = go ?? author;
    const opening = openingOf(run, projects);
    Object.assign(read.records, { code, open: opening, fix });
    [turns.code, turns.open, turns.fix, facts.reviews] = await Promise.all([
      turn("code", code),
      turn("open", opening),
      next.local
        ? turnOf(of(run.local?.sends?.at(-1)), catalog)
        : // A correction of improvements that is over says nothing more about its agent.
          improved?.done && fixId === improved.requestId
          ? { kind: "done" as const, rested: true }
          : turnOf(fix, catalog, !improving && run.done?.includes("fix")),
      Promise.all(
        reviewers.map(async ({ requestId, ...reviewer }) => {
          const record = projects.assignment(requestId);
          const reply = repliedTo(requestId);
          const answering = reply ? projects.assignment(reply) : record;
          if (answering) read.reviewers.set(requestId, answering);
          return {
            ...{ ...reviewerOf(reviewer), requestId },
            // What it does after an answer is its turn.
            turn: await turnOf(
              ...([answering, catalog, wasReviewed(requestId)] as const),
            ),
            inFolder:
              next.local && worksInFolder(reviewer, record, author, catalog),
          };
        }),
      ),
    ]);
    if (next.local)
      turns.commit = await turn("commit", committingOf(run, projects));
    const updating = !run.early?.end && lastSent(run);
    if (updating) turns.update = await turnOf(of(updating), catalog);
    const fixes = fixesOf(run);
    facts.fixes = fixes.map((f) => ({
      head: f.revision,
      base: f.baseRevision,
    }));
    if (fixes.length > settled) {
      read.records.conflicts = fixes.at(-1);
      turns.conflicts = await turnOf(fixes.at(-1), catalog);
    }
    // What its agent does after an answer is the turn of the step.
    const block = run.blocks?.at(-1);
    const answered = block && blockState(block);
    const reply =
      answered?.kind === "sent" && block!.step !== "review"
        ? projects.assignment(answered.requestId)
        : undefined;
    const replied =
      reply &&
      // An answer from before that version says nothing about it.
      !(
        block!.step === "code" &&
        code?.existingAgentId &&
        Date.parse(code.createdAt) > Date.parse(reply.createdAt)
      )
        ? await turnOf(reply, catalog)
        : undefined;
    if (replied && block!.step !== "review" && block!.step !== "final") {
      turns[block!.step] = replied;
      if (["code", "open", "fix", "conflicts"].includes(block!.step))
        read.records[block!.step as keyof Read["records"]] = reply;
    }
    if (replied && block!.step === "final") read.final = reply;
    if (turns.code.kind === "none")
      turns.code = { kind: "lost", reason: "Its agent was never started." };
    const { repository } = project;
    if (next.local) {
      const sent = sentTo(run.id);
      facts.reviews = facts.reviews.map((r) => heard(r, sent));
    }
    const writer = turns.open.kind === "none" ? turns.code : turns.open;
    if (
      run.pull ||
      (turns.commit && turns.commit.kind !== "none") ||
      hasEnded(writer) ||
      // It can start again, on this branch.
      hasFailed(writer) ||
      (writer.kind === "lost" && (writer.gone || writer.hidden || run.resumed))
    ) {
      const names = await branchesFor(run, project.root).catch(
        () => "unread" as const,
      );
      if (names === "unread" || names.length > 1) facts.unclear = names;
      else [facts.branch] = names;
      if (!next.local?.stays)
        facts.pull = await readPull(run, repository, facts.branch).catch(
          () => "unread" as const,
        );
      else facts.here = await hereOf(run, facts.branch);
    }
    const { pull } = facts;
    if (pull && pull !== "unread" && pull.branch) facts.branch = pull.branch;
    if (
      !next.open &&
      !next.local &&
      !pull &&
      turns.code.kind === "done" &&
      (run.again ||
        openBlock(run) ||
        !whyOwner(stores, run) ||
        !whyNotAgain(stores, run))
    )
      facts.work = await workOf(run, project.root, catalog);
    const reviewed = reviewers.flatMap((r) => of(r) ?? []);
    facts.reviewed = reviewed.find((r) => r.revision)?.revision;
    if (
      next.conflicts &&
      pull &&
      pull !== "unread" &&
      (pull.conflicts || (run.resumed && pull.conflicts === undefined))
    )
      facts.byHand = byHand(pull, catalog);
    const { late } = run;
    if (late) {
      const [first] = reviewed;
      facts.fixAsked =
        !!fix &&
        (!first || Date.parse(fix.createdAt) < Date.parse(first.createdAt));
      if (pull && pull !== "unread") facts.fixing = isMended(pull, catalog);
    }
    if (
      run.resumed &&
      !result &&
      !improving &&
      // In Ducky, what a reviewer sent says that it reviewed.
      !next.local &&
      pull &&
      pull !== "unread" &&
      // A review from before cannot take the place of a late one.
      (!late || reviewed.length)
    )
      await addOwnSteps(facts, pull, reviewed, fix, run, catalog);
    // The others ended, whatever became of their agents since.
    if (late)
      facts.reviews.unshift(
        ...(next.review ?? [])
          .filter((r) => !late.includes(r.requestId) && of(r))
          .map((r) => ({
            ...reviewerOf(r),
            turn: { kind: "done" as const, rested: true },
          })),
      );
    const { here } = facts;
    const work = here && here !== "unread" ? here.pull : pull;
    if (next.final && work && work !== "unread" && work.state === "OPEN") {
      await factsOf(
        ...([run, facts, work, project, catalog] as const),
        block?.step === "final" ? replied : undefined,
      );
    }
    if (next.local) {
      if (pull !== "unread")
        facts.local = await localFacts(run, facts, project, catalog);
      return facts;
    }
    if (
      (result && !improving) ||
      !pull ||
      pull === "unread" ||
      pull.state !== "OPEN"
    )
      return facts;
    const unfixed = !improving && (turns.fix.kind === "none" || facts.fixAsked);
    const ended = unfixed
      ? facts.reviews.length && facts.reviews.every((r) => hasEnded(r.turn))
      : hasEnded(turns.fix);
    if (ended && unfixed && !facts.fixAsked)
      facts.changes = await changesOf(
        run,
        project.root,
        pull,
        facts.reviewed,
        reviewed,
      );
    if (ended)
      facts.findings = await services
        // Never cached, because the next step starts on this answer.
        .readFindings(repository, pull.number, "", "fresh")
        .then(
          (found) => {
            read.findings = found;
            return foundIn(run, found, facts.reviewed);
          },
          () => "unread" as const,
        );
    return facts;
  }
  return { readFacts };
}

import { codeName } from "../services/index.ts";
import { randomUUID } from "node:crypto";
import { countFindings, secretNote, unansweredIn } from "../shared/local.ts";
import { type Run, type WorkflowRequest } from "../shared/schema/workflows.ts";
import { resumedState } from "../shared/workflows-runs.ts";
import { wasCorrected } from "./improvements.ts";
import { failedNote } from "./local.ts";
import { ok, refuse } from "./route.ts";
import { type Stores } from "./storage/index.ts";
import { noCode, pending, stop, wait } from "./turns.ts";
import { type Pulls } from "./workflows-pulls.ts";
import { type Starts } from "./workflows-starts.ts";
import { changed, queueAt } from "./workflows-states.ts";
import {
  type Decision,
  type Facts,
  type Found,
  type Next,
  type Pull,
  type Review,
  type Round,
} from "./workflows-types.ts";

const outcome = (
  { fixedKinds, inText, toRead, unresolved }: Found,
  reviews: Review[],
) => ({
  kind: "ready" as const,
  // Without a thread, zero would say that the review found nothing.
  open: inText && !unresolved ? undefined : unresolved,
  ...(toRead?.length && { toRead }),
  ...(Object.values(fixedKinds ?? {}).some(Boolean) && { fixedKinds }),
  note:
    [
      inText &&
        "A review has findings in its text. Read them on the pull request.",
      ...unposted(reviews),
    ]
      .filter(Boolean)
      .join(" ") || undefined,
});

// Where to read the reviews that are not on the code service.
export const unposted = (reviews: Review[]) =>
  reviews
    .filter((r) => !r.posts)
    .map((r) => `The review of ${r.name} is in the answer of its agent.`);

export function followFix(run: Run, facts: Facts): Decision {
  const { findings, reviews, turns } = facts;
  const held = pending(run, "fix", turns.fix);
  if (held) return held;
  if (turns.fix.kind === "done" && !turns.fix.rested) return wait("fix");
  if (!findings || findings === "unread") return wait("fix", noCode);
  return {
    ...outcome(findings, reviews),
    ...(wasCorrected(run) && { fixed: true as const }),
  };
}

// What follows reviews that all ended, with the findings that they posted.
export function toFix(run: Run, facts: Facts, posting: Review[]): Decision {
  const { next } = run;
  const { reviews, turns } = facts;
  const findings = facts.findings as Found;
  const pull = facts.pull as Pull;
  const { open } = findings;
  // The code service can show a new comment late. With several reviewers, those of one
  // do not say that the others arrived.
  if (
    (!open.length || posting.length > 1) &&
    posting.some(({ turn }) => turn.kind === "done" && !turn.rested)
  )
    return wait("review");
  // Ducky cannot tell if that review was asked to post its findings.
  if (facts.reviewedByHand && !findings.unresolved && !findings.inText)
    return {
      kind: "ready",
      note: [
        `The review that you started has no open finding on ${codeName()}. Read the answer of its agent.`,
        ...unposted(reviews),
      ].join(" "),
    };
  // The approved fix can start only once.
  if (run.late && facts.fixAsked)
    return { ...outcome(findings, reviews), fixed: true };
  if (
    !open.length ||
    !next.fix ||
    facts.fixAsked ||
    // The owner can have sent them after the others ended.
    (run.late && findings.answered)
  )
    return outcome(findings, reviews);
  // Only a fix that Ducky does not remember can have done it.
  if (findings.answered)
    return stop("fix", "An agent already answered the findings.");
  if (!next.fix.bot && turns.code.kind === "working")
    return wait("fix", "The agent that wrote the code is working.");
  return { kind: "start", step: "fix", pull, findings: open };
}

export function createFindings(
  stores: Stores,
  {
    accept,
    startLocal,
    wasStarted,
  }: Pick<Pulls, "accept"> & Pick<Starts, "startLocal" | "wasStarted">,
) {
  const { workflows } = stores;
  // Before the start, so that a crash or another check cannot ask twice. The task stays at
  // its review while a reviewer still works.
  async function fixHere(
    round: Round,
    {
      commit,
      during,
      findings,
    }: Extract<Decision, { step: "fix"; commit: string }>,
  ): Promise<Next> {
    const { catalog, checkedAt, facts, now } = round;
    const at = during ? "review" : "fix";
    const { sends = [], ...local } = round.run.local!;
    const last = sends.at(-1);
    const waits = last && !wasStarted("fix", last.requestId);
    const send = {
      requestId: waits ? last.requestId : randomUUID(),
      ...{ at: now, commit, findings },
    };
    round.mark({ ...wait(at), queue: queueAt(round.run, at) });
    workflows.change(round.run.id, {
      local: {
        ...local,
        sends: [...(waits ? sends.slice(0, -1) : sends), send],
      },
    });
    round.run = workflows.run(round.run.id)!;
    const next = await startLocal(
      round.run,
      { step: "fix", commit, ...(during && { at: "review" }) },
      { ...round.run.next.fix!, requestId: send.requestId },
      ...([facts.branch!, catalog, checkedAt] as const),
    );
    if (next.kind !== "stopped") return next;
    // The findings can stay as they are, so the owner always has another way on.
    const failed = { ...send, failed: next.reason };
    workflows.change(round.run.id, {
      local: {
        ...round.run.local,
        sends: [...round.run.local!.sends!.slice(0, -1), failed],
      },
    });
    // The owner is asked once the reviewers ended.
    return during
      ? wait("review")
      : wait("fix", failedNote(next.reason, facts), true);
  }

  // What the owner does when who fixes the findings ended without every answer.
  function goOnWithout(
    id: string,
    request: Extract<WorkflowRequest, { type: "resend" | "anyway" }>,
  ) {
    const run = workflows.run(id)!;
    const { send, type } = request;
    if ("head" in request && request.head) return accept(run, request.head);
    const { dismissed, state } = run;
    const { sends = [], ...local } = run.local ?? {};
    const findings = stores.local.findings(id);
    const open = unansweredIn(findings, local);
    if (
      dismissed ||
      state.kind !== "waiting" ||
      state.step !== "fix" ||
      !state.you ||
      !open.length ||
      sends.at(-1)?.requestId !== send
    )
      return changed();
    const at = new Date().toISOString();
    if (type === "anyway") {
      const secret = secretNote(countFindings(findings));
      if (secret) return refuse(409, secret);
    }
    workflows.change(id, {
      state: resumedState("fix"),
      // As with Resume, the owner looked at it.
      restored: undefined,
      local:
        type === "anyway"
          ? { ...local, sends, anyway: at }
          : {
              ...local,
              sends: [
                ...sends,
                {
                  ...{ requestId: randomUUID(), at, commit: local.commit! },
                  findings: open.map((f) => f.id),
                },
              ],
            },
    });
    return ok();
  }

  // The owner replaced the secret, also when the task is over.
  function setReplaced(id: string, finding: string) {
    const known = stores.local.findings(id).find((f) => f.id === finding);
    if (!known?.secret || known.replacedAt) return changed();
    stores.local.replaced(finding);
    return ok();
  }
  return { fixHere, goOnWithout, setReplaced };
}

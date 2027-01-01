// The decisions of the owner, copied from the work where they were made. Some are kept aside
// for a test. This is the only file that gives the text of a decision to a prompt.
import { createHash } from "node:crypto";
import { isOfOwner } from "../shared/blocked.ts";
import { isOver } from "../shared/completions.ts";
import { checkState, isAlone, lastCheck } from "../shared/final.ts";
import { evaluationComment } from "../shared/evaluations.ts";
import { type Block } from "../shared/schema/blocks.ts";
import { type Check } from "../shared/schema/checks.ts";
import {
  correctionKinds,
  type Choice,
  type ChoiceKind,
} from "../shared/schema/choices.ts";
import { compassLimits } from "../shared/schema/compass.ts";
import {
  type Completion,
  type CompletionEvent,
} from "../shared/schema/completions.ts";
import { type Design } from "../shared/schema/designs.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type Ended } from "./sources/roles.ts";
import { type Stores } from "./storage/index.ts";

export type Made = Omit<Choice, "use">;

type Found = Pick<Made, "id" | "at" | "kind" | "asked" | "said" | "click">;

// What the owner wrote to change the work of a bot. Without `asked`, nobody knows any more
// what it was about.
export type Correction = Pick<Made, "id" | "at" | "kind" | "said" | "runId"> & {
  asked?: string;
  kept: boolean;
};

// Another prompt can already have the others, such as the one of a teammate who builds an
// evaluated idea, or the owner answered them for the proposals.
const keepable: ChoiceKind[] = ["check", "block", "design", "completion"];

// How many decisions a proposal needs. Ducky keeps none aside below that.
export const enough = 5;

// How many of them one agent reads at most, the latest first.
const mostGiven = 150;

export const asIs = {
  merge: "Merge it as it is.",
  approve: "Approve this design as it is.",
  start: "Start the work.",
  close: "Close the task without the work.",
  leave: "Leave the task open.",
};

type Advice =
  { do: "merge" | "approve" | "complete" } | { do: "send"; message: string };

const askedWith = (question: string, advice?: Advice | string) => {
  const what =
    typeof advice === "string"
      ? advice
      : advice?.do === "send"
        ? advice.message
        : advice && `${advice.do} it.`;
  return what ? `${question}\nRecommended: ${what}` : question;
};

const isMessage = (text: string, advice?: Advice) =>
  advice?.do === "send" && advice.message === text;

function ofCheck(check: Check, wasByYou: boolean): Found[] {
  const { answer, events, requestId } = check;
  // These are the words of the Chief of Staff.
  if (answer?.talk) return [];
  const last = events.at(-1);
  const asked = askedWith(
    answer?.question ??
      answer?.reason ??
      events.flatMap((e) => (e.kind === "asked" ? e.reason : [])).join("\n"),
    answer?.recommend,
  );
  const texts = events.flatMap((e): Found[] =>
    (e.kind === "again" || (e.kind === "sent" && !e.late)) && e.text && !e.talk
      ? [
          {
            ...{ id: `check:${requestId}:${e.at}`, at: e.at, kind: "check" },
            ...{ asked, said: e.text },
            click: isMessage(e.text, answer?.recommend),
          },
        ]
      : [],
  );
  const wentOn = events.some((e) =>
    ["sent", "again", "outdated"].includes(e.kind),
  );
  const isMerge =
    answer?.kind === "ask" &&
    last?.kind === "merged" &&
    last.by === "you" &&
    wasByYou &&
    !wentOn;
  return isMerge
    ? [
        {
          ...{ id: `check:${requestId}:merged`, at: last.at, kind: "check" },
          ...{ asked, said: asIs.merge, click: true },
        },
      ]
    : texts;
}

// What the owner sent back, also when the conversation changed the answer later. `ofCheck` then
// gives nothing, because the question is in the words of the Chief of Staff.
function correctionsIn(check: Check): (Omit<Found, "asked"> & {
  asked?: string;
})[] {
  const known = new Map(ofCheck(check, false).map((f) => [f.id, f]));
  return check.events.flatMap((e) => {
    if ((e.kind !== "sent" && e.kind !== "again") || !e.text || e.talk)
      return [];
    // The Chief of Staff recommended it, and the owner did not answer.
    if (e.kind === "sent" && e.late) return [];
    const id = `check:${check.requestId}:${e.at}`;
    return [
      known.get(id) ?? {
        ...{ id, at: e.at, kind: "check" as const },
        ...{ said: e.text, click: false },
      },
    ];
  });
}

function ofBlock(block: Block): Found[] {
  const replies = block.answer?.answers ?? [];
  const all = replies.map((r) => askedWith(r.question, r.message)).join("\n\n");
  return block.events.flatMap((e): Found[] => {
    if (e.kind !== "sent" || e.by !== "you" || e.talk || e.unsent) return [];
    const { answers, at, text } = e;
    const base = { at, kind: "block" as const };
    const id = `block:${block.id}:${at}`;
    if (!answers)
      return [
        {
          ...{ ...base, id, asked: all || block.said, said: text },
          click: replies.length === 1 && replies[0].message === text,
        },
      ];
    return answers.flatMap((said, i) =>
      isOfOwner(block, i, e)
        ? [
            {
              ...{ ...base, id: `${id}:${i}`, said },
              asked: replies[i]
                ? askedWith(replies[i].question, replies[i].message)
                : block.said,
              click: replies[i]?.message === said,
            },
          ]
        : [],
    );
  });
}

function ofApproval({ checks = [], end }: Design): Found[] {
  const last = checks.at(-1);
  const { answer } = last ?? {};
  return end?.kind === "approved" &&
    !end.by &&
    answer?.kind === "ask" &&
    last!.version === end.version
    ? [
        {
          ...{ id: `design:${last!.id}:approved`, at: end.at, kind: "design" },
          asked: askedWith(answer.question ?? answer.reason, answer.recommend),
          ...{ said: asIs.approve, click: true },
        },
      ]
    : [];
}

// What the owner sent about the end of a task, and whether it answers a question that the agent
// asked itself.
const repliesIn = ({ events, id }: Completion) =>
  events.flatMap((e, i): { found: Found; toAgent: boolean }[] => {
    if (e.kind !== "sent" || e.by !== "you" || e.about) return [];
    const before = events
      .slice(0, i)
      .findLast((b) => b.kind === "question" || b.kind === "judged");
    if (!before?.question) return [];
    const { kind, question, recommend } = before;
    const found: Found = {
      ...{ id: `completion:${id}:${e.at}`, at: e.at, kind: "completion" },
      ...{ asked: askedWith(question, recommend), said: e.text },
      click:
        typeof recommend === "string"
          ? recommend === e.text
          : isMessage(e.text, recommend),
    };
    return [{ found, toAgent: kind === "question" }];
  });

const ofCompletion = (value: Completion) =>
  repliesIn(value).map(({ found }) => found);

// What this event says that the owner decided about an idea.
function decidedBy(event: CompletionEvent) {
  switch (event.kind) {
    case "over":
      return event.chose && asIs[event.chose];
    case "completed":
      return event.by === "you" ? asIs.close : undefined;
    case "left":
      return asIs.leave;
  }
}

const ofEvaluation = ({ events, id }: Completion): Found[] =>
  events.flatMap((e, i): Found[] => {
    const said = decidedBy(e);
    const before = events.slice(0, i).findLast((b) => b.kind === "evaluated");
    return said && before
      ? [
          {
            ...{ id: `evaluation:${id}:${e.at}`, at: e.at, kind: "evaluation" },
            asked: `What happens with this idea?\n${evaluationComment(before)}`,
            ...{ said, click: true },
          },
        ]
      : [];
  });

// What the owner is asked about a design that they change.
export function changeOf(
  { build, checks = [], projectId }: Design,
  {
    at,
    requestId,
    text,
    version,
  }: Record<"at" | "requestId" | "text" | "version", string>,
): Made {
  const { answer } = checks.findLast((c) => c.version === version) ?? {};
  const question = answer?.kind === "ask" ? answer.question : undefined;
  return {
    ...{ id: `design:${requestId}`, projectId, at, kind: "design" },
    asked: question
      ? askedWith(question, answer!.recommend)
      : "What has to change in this design?",
    ...{ said: text, click: isMessage(text, answer?.recommend) },
    runId: build.requestId,
  };
}

// Whether nothing changes any more in this work. A stopped one can go on.
export const isFinished = (run: Run) => {
  const last = lastCheck(run);
  return (
    !!run.dismissed ||
    (run.state.kind === "stopped" && !!run.state.closed) ||
    (!!last && checkState(last).kind === "merged")
  );
};

const digest = (id: string) => createHash("sha256").update(id).digest("hex");

export function createChoices(
  stores: Pick<
    Stores,
    | "choices"
    | "completions"
    | "corrections"
    | "designs"
    | "roadmaps"
    | "workflows"
  >,
) {
  const { choices, completions, designs, roadmaps, workflows } = stores;

  // Every workflow of the project, also those that ended long ago.
  const runsOf = (projectId: string) =>
    workflows.since("").filter((r) => r.projectId === projectId);

  // The decisions of finished work. `ended` says who merged each pull request.
  function madeIn(projectId: string, ended: Ended[]): Made[] {
    const byYou = new Set(ended.flatMap((p) => (p.byYou ? [p.number] : [])));
    const runs = runsOf(projectId).filter(isFinished);
    const finished = new Map(runs.map((r) => [r.id, r]));
    const own = (found: Found[], runId?: string): Made[] =>
      found.map((f) => ({
        ...{ ...f, projectId, runId },
        pull: finished.get(runId ?? "")?.pull?.number,
      }));
    return [
      ...runs.flatMap((run) =>
        own(
          [
            ...(run.checks ?? []).flatMap((c) =>
              ofCheck(c, !!run.pull && byYou.has(run.pull.number)),
            ),
            ...(run.blocks ?? []).flatMap(ofBlock),
          ],
          run.id,
        ),
      ),
      ...designs.all().flatMap((design) => {
        const run = finished.get(design.build.requestId);
        return design.projectId === projectId && run
          ? own(
              [
                ...ofApproval(design),
                ...(design.blocks ?? []).flatMap(ofBlock),
              ],
              run.id,
            )
          : [];
      }),
      ...completions
        .list()
        .filter((c) => c.projectId === projectId)
        .flatMap((c) =>
          own([...(isOver(c) ? ofCompletion(c) : []), ...ofEvaluation(c)]),
        ),
      ...roadmaps.list().flatMap(({ id, projectId: of, state, steps }) =>
        of === projectId && state.kind === "refused" && state.reason
          ? own([
              {
                ...{ id: "plan:" + id, at: state.at, kind: "plan" },
                asked: ["Do these steps?", ...steps.map((s) => s.reason)].join(
                  "\n",
                ),
                ...{ said: `No. ${state.reason}`, click: false },
              },
            ])
          : [],
      ),
    ];
  }

  // The words about a design count once its work is finished too.
  function settled(projectId: string) {
    const all = choices.of(projectId);
    const open = new Set(
      all.some((c) => c.kind === "design")
        ? runsOf(projectId).flatMap((r) => (isFinished(r) ? [] : [r.id]))
        : [],
    );
    const stopped = new Set(
      designs
        .all()
        .flatMap((d) => (d.end?.kind === "stopped" ? [d.build.requestId] : [])),
    );
    const known = new Set(runsOf(projectId).map((r) => r.id));
    return all.filter(
      ({ kind, runId = "" }) =>
        kind !== "design" ||
        (known.has(runId) ? !open.has(runId) : stopped.has(runId)),
    );
  }

  const isGiven = ({ use }: Choice) => use !== "kept" && use !== "void";

  const readable = (projectId: string) =>
    settled(projectId).filter(isGiven).slice(-mostGiven);

  // What the owner wrote to correct a bot, also in work that goes on, the oldest first. With
  // `works`, it reads only the workflows and the results of these launches.
  function corrections(projectId: string, works?: string[]): Correction[] {
    const known = choices.of(projectId);
    const uses = new Map(known.map((c) => [c.id, c.use]));
    const stored = known.filter((c) => !works || works.includes(c.runId ?? ""));
    const isOwn = (value: { projectId: string }) =>
      value.projectId === projectId;
    const runs = works
      ? works.flatMap((id) => workflows.run(id) ?? []).filter(isOwn)
      : runsOf(projectId);
    const replies = (
      works
        ? works.flatMap((id) => completions.get(id) ?? [])
        : completions.list()
    )
      .filter(isOwn)
      .flatMap((c) => repliesIn(c).map((r) => ({ ...r, runId: c.id })));
    // An answer to the question of an agent corrects nothing.
    const answers = new Set(
      replies.flatMap((r) => (r.toAgent ? [r.found.id] : [])),
    );
    const live = [
      ...runs.flatMap((run) =>
        (run.checks ?? [])
          .flatMap(correctionsIn)
          .map((f) => ({ ...f, runId: run.id })),
      ),
      ...replies.map(({ found, runId }) => ({ ...found, runId })),
    ];
    // The live ones win. A design is only in the store, and so is work that is gone.
    const all = new Map(
      [...stored, ...live]
        .filter((c) => correctionKinds.includes(c.kind) && !answers.has(c.id))
        .map((c) => [c.id, c]),
    );
    return [...all.values()]
      .filter((c) => !c.click && uses.get(c.id) !== "void")
      .map(({ id, at, kind, said, asked, ...c }) => ({
        ...{ id, at, kind, said, asked },
        runId: "runId" in c ? c.runId : undefined,
        kept: uses.get(id) === "kept",
      }))
      .sort((a, b) => (a.at + a.id < b.at + b.id ? -1 : 1));
  }

  return {
    madeIn,
    corrections,
    collect: (projectId: string, ended: Ended[]) =>
      choices.add(madeIn(projectId, ended)),
    record: (made: Made) => choices.add([made]),
    // Keeps some aside before an agent proposes. The answer is how many there are now.
    setAside(projectId: string) {
      const ready = new Set(settled(projectId).map((c) => c.id));
      // The words that another agent read, or will always read, are no secret for a test.
      const seen = stores.corrections.of(projectId);
      const isSeen = (id: string) => {
        const marks = seen.get(id);
        return !!marks && (marks.read || marks.never);
      };
      choices.pick(projectId, "kept", (all) => {
        const own = all.filter((c) => ready.has(c.id));
        const kept = all.filter((c) => c.use === "kept").length;
        const free = own.filter(
          (c) => c.use === "new" && keepable.includes(c.kind) && !isSeen(c.id),
        );
        const wanted = Math.min(
          compassLimits.kept,
          Math.floor((free.length + kept) / 3),
        );
        const more = Math.max(0, wanted - kept);
        const left =
          own.filter((c) => isGiven(c) && c.kind !== "question").length - more;
        if (left < enough) return [];
        return free
          .map((c) => c.id)
          .sort((a, b) => (digest(a) < digest(b) ? -1 : 1))
          .slice(0, more);
      });
      return choices.of(projectId).filter((c) => c.use === "kept").length;
    },
    // How many are aside, and the work that nothing may say more about.
    aside(projectId: string) {
      const kept = choices.of(projectId).filter((c) => c.use === "kept");
      const runs = new Set(kept.flatMap((c) => c.runId ?? []));
      const pulls = runsOf(projectId).flatMap((r) =>
        runs.has(r.id) && r.pull ? [r.pull.number] : [],
      );
      return {
        ...{ count: kept.length, runs },
        pulls: new Set([...pulls, ...kept.flatMap((c) => c.pull ?? [])]),
      };
    },
    // The texts for an agent that proposes. Never one that is kept aside.
    forPrompt(projectId: string) {
      const found = readable(projectId);
      choices.mark(
        found.flatMap((c) => (c.use === "new" ? [c.id] : [])),
        "given",
      );
      return found.map(({ asked, at, click, id, kind, pull, said, use }) => ({
        ...{ id, at, kind, asked, said, click, pull },
        ...(use === "correction" && { correction: true as const }),
      }));
    },
    // The decisions that a proposal can name, with what the page shows about them.
    known: (projectId: string) =>
      new Map(
        choices
          .of(projectId)
          .filter((c) => c.use === "given" || c.use === "correction")
          .map(({ asked, at, id, kind, pull, runId, said }) => [
            id,
            { asked, at, kind, pull, runId, said },
          ]),
      ),
    // Only for the agent that writes the situations of a test.
    casesFor: (projectId: string) =>
      choices
        .of(projectId)
        .filter((c) => c.use === "kept")
        .map(({ asked, id, said }) => ({ id, asked, said })),
    // The owner says what was wrong. Neither one is in a later test.
    judge: (id: string, wrong: "principle" | "answer") =>
      choices.mark([id], wrong === "principle" ? "correction" : "void"),
    // A kept one that no test can ask. The proposals get it, because only the owner says that
    // a decision is wrong.
    release: (id: string) => choices.mark([id], "given"),
    // What the owner wrote in their own words, for a count and never for a prompt. `of` begins
    // like the ID of a decision, with the ID of the design for a change of one.
    written: (projectId: string) =>
      [
        ...madeIn(projectId, []),
        ...choices.of(projectId).filter((c) => c.kind === "design"),
      ]
        .filter((c) => !c.click)
        .map(({ at, id, kind, runId }) => {
          const design =
            kind === "design" && runId ? designs.ofWork(runId)?.id : undefined;
          return { at, of: design ? "design:" + design : id };
        }),
    // What the Chief of Staff decided alone. It shows nothing about the owner.
    aloneIn(projectId: string, without: Set<string>) {
      return runsOf(projectId)
        .filter((r) => isFinished(r) && !without.has(r.id))
        .flatMap((r) => (r.checks ?? []).filter(isAlone))
        .flatMap((c) => c.answer!.decisions ?? [])
        .slice(-40);
    },
  };
}

export type ChoiceEngine = ReturnType<typeof createChoices>;

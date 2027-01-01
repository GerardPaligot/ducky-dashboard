// Every answer and every change that can come in the world of `forever.fixture.ts`, and the
// tables that name each state of a workflow, a plan and a design. A state that is missing in
// one of them does not compile.
import {
  checkState,
  lastCheck,
  reviewAsks,
  timesAsked,
  toTryOf,
} from "../shared/final.ts";
import { askingBlock, canCheckAgain, openBlock } from "../shared/blocked.ts";
import { countFindings, unansweredIn } from "../shared/local.ts";
import { toReadIn, isImproving } from "../shared/improvements.ts";
import { openChoice } from "../shared/reviewer-choice.ts";
import { type Verdict } from "../shared/schema/checks.ts";
import { type LocalFinding } from "../shared/schema/local.ts";
import {
  canResume,
  canReview,
  canStop,
  finalAnswer,
  showRun,
} from "../shared/workflows-runs.ts";
import {
  at,
  changes,
  check,
  commit,
  createEngine,
  newId,
  now,
  openPull,
  other,
  pass,
  set,
  setAgent,
  type Row,
  type World,
} from "./forever.fixture.ts";
import { isTold, jobOf, type Job } from "./forever-jobs.fixture.ts";
import { outagesFor, type Event } from "./forever-explore.fixture.ts";
import { nobodyAnswers } from "./forever-late.fixture.ts";
import { grow, within } from "./forever-git.fixture.ts";
import { wordsOf } from "./verdicts.ts";

const over = (row: Row, more: Partial<Row> = {}) =>
  setAgent(row.id, {
    ...{ status: "done", completed: true, said: "Done.", asks: undefined },
    ...more,
  });

const change = (more: Partial<World["pull"]>) =>
  set({ pull: { ...now().pull!, ...more } });

// What the code service says after a new commit. It decides again only where that matters.
function push() {
  const id = commit();
  const { kind, pull } = now();
  if (pull)
    change({
      ...(kind.final && { ci: "pending" }),
      ...(kind.conflicts && !pull.conflicts && { conflicts: undefined }),
    });
  return id;
}

// Whether the last check that sent the work back expects no commit.
function expectsNone() {
  const last = lastCheck(now().run);
  const state = last && checkState(last);
  return (
    state?.kind === "sent" &&
    state.text === undefined &&
    last!.answer?.newCommit === false
  );
}

const open = () => {
  const { conflicts, final } = now().kind;
  openPull({
    ci: final ? "pending" : "passed",
    conflicts: conflicts ? undefined : false,
  });
};

const answerThreads = (more: { resolved: boolean; fix?: string }) =>
  set({
    threads: now().threads.map((t) =>
      t.resolved
        ? t
        : { ...t, comments: t.comments + 1, answered: true, ...more },
    ),
  });

const words = { reason: "Because.", decisions: [] };

function verdict(row: Row, value: Verdict) {
  changes.answer(now().run.id, row.job, { ...wordsOf(value), at: at() });
  over(row);
}

// What a reviewer in Ducky sends, once.
function sendReview(row: Row, found?: Partial<LocalFinding>) {
  const { findings, launches, reviews, run } = now();
  const { botId, revision } = launches.find((l) => l.requestId === row.job)!;
  const about = { runId: run.id, botId, at: at(), commit: revision! };
  set({
    reviews: [...reviews, { ...about, id: row.job }],
    findings: found
      ? [
          ...findings,
          {
            ...{ ...about, id: row.job + ".1", reviewer: row.job },
            ...{ type: "fix", file: "src/app.ts", text: "Wrong.", ...found },
          },
        ]
      : findings,
  });
  over(row);
}

function answerFindings(answer: LocalFinding["answer"]) {
  const { findings, run } = now();
  const asked = run.local!.sends!.at(-1)!.findings;
  set({
    findings: findings.map((f) =>
      asked.includes(f.id) && !f.answer ? { ...f, answer } : f,
    ),
  });
}

const commitSaid = (row: Row) =>
  over(row, { said: "Ready for review: " + now().head });

// What an agent can do in its step, but for the ends that each one can have.
const results: Record<Job, (row: Row) => Record<string, () => void>> = {
  code: (row) => ({
    "writes the code": () => {
      if (!now().run.next.local) push();
      over(row);
    },
  }),
  commit: (row) => ({
    "commits the work": () => {
      push();
      commitSaid(row);
    },
  }),
  open: (row) => ({
    "opens the pull request": () => {
      if (!now().pull) open();
      over(row);
    },
  }),
  review: (row) =>
    now().run.next.local
      ? {
          "finds nothing": () => sendReview(row),
          "finds a bug": () => sendReview(row, { kind: "bug" }),
          ...(!now().kind.early &&
            !now().kind.answers && {
              "finds a secret": () =>
                sendReview(row, { kind: "bug", secret: true }),
            }),
          ...(now().kind.improves && {
            "finds an improvement": () =>
              sendReview(row, { kind: "improvement", toRead: true }),
          }),
        }
      : {
          "finds nothing": () => over(row),
          "finds a bug": () => {
            const { threads } = now();
            const thread = { comments: 1, answered: false, robot: true };
            set({
              threads: [
                ...threads,
                {
                  ...{ ...thread, id: threads.length + 1, resolved: false },
                  ...{ launch: row.job, number: 1, kind: "bug" },
                },
              ],
            });
            over(row);
          },
          ...(now().kind.improves && {
            "finds an improvement": () => {
              set({ improvements: [...now().improvements, row.job] });
              over(row);
            },
          }),
        },
  fix: (row) =>
    now().run.next.local
      ? {
          "fixes the findings": () => {
            const commit = push();
            answerFindings({ kind: "fixed", at: at(), commit });
            commitSaid(row);
          },
          "refuses the findings": () => {
            answerFindings({ kind: "refused", at: at(), reason: "No." });
            commitSaid(row);
          },
        }
      : {
          "fixes the findings": () => {
            answerThreads({ resolved: true, fix: push() });
            over(row);
          },
          "refuses the findings": () => {
            answerThreads({ resolved: false });
            over(row);
          },
        },
  conflicts: (row) => ({
    "solves the conflicts": () => {
      push();
      change({ conflicts: false });
      over(row);
    },
    "pushes, and the conflicts stay": () => {
      push();
      over(row);
    },
  }),
  update: (row) => ({
    "joins the merged code": () => {
      const { commits, id } = grow(now(), [now().head, now().main]);
      set({ commits, head: id, ids: now().ids + 1, clash: undefined });
      over(row);
    },
  }),
  check: (row) => {
    const { head, pull, run } = now();
    return {
      "says merge": () =>
        verdict(row, {
          ...{ answer: "merge", commit: head, ...words },
          ...(now().kind.answers && { toTry: "Try it on a phone." }),
        }),
      "sends the work back": () =>
        verdict(row, {
          ...{ answer: "back", commit: head, to: "findings", ...words },
          newCommit: true,
        }),
      // Work that stays on this Mac always needs a commit.
      ...(!run.next.local?.stays && {
        "wants another description": () =>
          verdict(row, {
            ...{ answer: "back", commit: head, to: "findings", ...words },
            newCommit: false,
          }),
      }),
      ...(pull?.ci === "failed" && {
        "sends the CI back": () =>
          verdict(row, {
            ...{ answer: "back", commit: head, to: "ci", ...words },
            newCommit: true,
          }),
      }),
      "asks the owner": () =>
        verdict(row, {
          ...{ answer: "ask", commit: head, because: "scope", ...words },
          question: "Which one?",
          recommend:
            now().kind.answers === "later"
              ? { do: "send", message: "Change it." }
              : { do: "merge" },
        }),
      // Else Ducky refuses this answer.
      ...(timesAsked(run) < reviewAsks &&
        pull?.ci !== "failed" && {
          "asks for a proof": () =>
            verdict(row, {
              ...{ answer: "review", commit: head, points: ["It works."] },
              ...{ ...words, reviewer: run.next.review?.[0].requestId },
            }),
        }),
    };
  },
  fixing: (row) => ({
    ...(expectsNone() && { "corrects the description": () => over(row) }),
    "pushes a correction": () => {
      push();
      over(row);
    },
  }),
  proof: () => ({}),
  look: (row) => {
    const asked = now().run.blocks!.at(-1)!;
    const reply = (answer: "answer" | "ask") => () => {
      const { run } = now();
      const block = run.blocks!.at(-1)!;
      const given = { question: "Which one?", message: "This one." };
      if (block.id === row.job)
        changes.changeBlock(run.id, block, {
          ...block,
          answer: {
            at: at(),
            answers: [
              answer === "ask"
                ? { ...given, answer, because: "scope", reason: "Because." }
                : { ...given, answer, reason: "Because." },
            ],
          },
        });
      over(row);
    };
    return {
      "answers the agent": reply("answer"),
      "leaves it to the owner": reply("ask"),
      ...(canCheckAgain(asked, now().run.next.local) && {
        "says that nothing is left": () => {
          const { run } = now();
          const block = run.blocks!.at(-1)!;
          if (block.id === row.job)
            changes.changeBlock(run.id, block, {
              ...block,
              nothingLeft: { at: at(), reason: "It is done." },
            });
          over(row);
        },
      }),
    };
  },
  talk: () => ({}),
  choose: (row) => {
    const choose = (leaves: boolean) => () => {
      const { run } = now();
      const about = openChoice(run)?.about ?? [];
      const left = about.map((id) => [id, "Not needed."]);
      changes.answerChoice(run.id, row.job, {
        ...{ at: at(), left: leaves ? Object.fromEntries(left) : {} },
      });
      over(row);
    };
    return {
      "needs every reviewer": choose(false),
      "leaves a reviewer out": choose(true),
    };
  },
};

const names: Record<Job, string> = {
  code: "the author",
  commit: "the author, asked to commit,",
  open: "the author, asked for the pull request,",
  review: "the reviewer",
  fix: "who fixes the findings",
  conflicts: "who solves the conflicts",
  update: "who joins the merged code",
  check: "the final check",
  fixing: "who got the work back",
  proof: "who looks for the proof",
  look: "the Chief of Staff, asked about the agent,",
  talk: "the Chief of Staff, reading the task,",
  choose: "the Chief of Staff, choosing the reviewers,",
};

function ofAgent(row: Row): Event[] {
  const { kind, run } = now();
  const job = jobOf(run, row.job);
  if (!job) return [];
  // Two reviewers can work at the same time.
  const place = run.next.review?.findIndex((r) => r.requestId === row.job) ?? 0;
  const name = names[job] + (place > 0 ? ` ${place + 1}` : "");
  const event = (what: string, run: () => void): Event => ({
    name: `${name} ${what}`,
    ...{ by: "agent", run },
  });
  const works = () =>
    setAgent(row.id, { status: "running", completed: false, asks: undefined });
  if (row.status === "waiting")
    return [
      {
        name: `the owner answers ${name} in the tool`,
        by: "owner",
        run: works,
      },
    ];
  if (row.status !== "running") {
    const { state } = run;
    // The owner can write to the agent that the task is about, without a launch.
    const mine = openBlock(run)?.block.agentId ?? "agent-" + run.id;
    return !run.dismissed &&
      (state.kind === "stopped" || (state.kind === "waiting" && state.you)) &&
      row.id === mine &&
      !isTold(run, row.job)
      ? [
          {
            name: `the owner writes to ${name} in the tool`,
            ...{ by: "owner", run: works },
          },
        ]
      : [];
  }
  const asks = {
    ...{ id: "q" + (now().ids + 1), questions: ["Which one?"] },
    text: "Which one?",
  };
  const trouble = (what: string, run: () => void): Event => ({
    ...event(what, run),
    trouble: true,
  });
  return [
    ...Object.entries(results[job](row)).map(([what, does]) =>
      event(what, does),
    ),
    trouble("ends with nothing", () => over(row)),
    trouble("fails", () => over(row, { status: "failed", completed: false })),
    trouble("ends, and nobody can tell how", () =>
      over(row, { completed: null }),
    ),
    trouble("waits for a permission", () =>
      setAgent(row.id, { status: "waiting" }),
    ),
    ...(kind.answers &&
    !["check", "look", "talk", "proof", "choose"].includes(job)
      ? [
          trouble("asks inside its turn", () => {
            newId();
            setAgent(row.id, { status: "waiting", asks });
          }),
        ]
      : []),
  ];
}

function ofService(): Event[] {
  const { commits, head, kind, main, pull, run } = now();
  const event = (
    name: string,
    run: () => void,
    by: Event["by"] = "service",
  ): Event => ({ name, by, run });
  const breaks = outagesFor(kind).map(([outage, name]): Event => ({
    ...{ name, by: "surprise" },
    async run() {
      set({ outage: outage as World["outage"] });
      await check();
      pass(3);
      await check();
      pass(3);
      set(other.ended());
    },
  }));
  const canLand =
    !pull &&
    kind.local === "opens" &&
    !kind.early &&
    !!run.local?.commit &&
    !within(commits, main).has(head);
  // Then nothing is left to send.
  const land = () => {
    const { commits, id } = grow(now(), [main, head]);
    set({ commits, main: id, ids: now().ids + 1 });
  };
  if (canLand)
    return [
      ...breaks,
      event("the default branch gets the work", land, "surprise"),
    ];
  if (!pull || pull.state === "MERGED") return breaks;
  if (pull.state === "CLOSED")
    return [
      event(
        "somebody opens the pull request again",
        () => change({ state: "OPEN" }),
        "surprise",
      ),
    ];
  // Its base branch gets a commit that does not fit.
  const clash = () => {
    const { commits, id } = grow(now(), [main]);
    set({ commits, main: id, ids: now().ids + 1 });
    change({ conflicts: true });
  };
  return [
    ...breaks,
    event("somebody pushes a commit", () => void push(), "surprise"),
    ...(kind.final
      ? pull.ci === "pending"
        ? [
            event("CI passes", () => change({ ci: "passed" })),
            event("CI fails", () => change({ ci: "failed" })),
          ]
        : [event("CI runs again", () => change({ ci: "pending" }), "surprise")]
      : []),
    ...(kind.conflicts || kind.final
      ? pull.conflicts === undefined
        ? [
            event("it has no conflicts", () => change({ conflicts: false })),
            event("it has conflicts", clash),
          ]
        : [
            event(
              "the code service decides the conflicts again",
              () => change({ conflicts: undefined }),
              "surprise",
            ),
            ...(pull.conflicts
              ? []
              : [event("conflicts come", clash, "surprise")]),
          ]
      : []),
  ];
}

// The earlier step of one that started early.
function ofEarlier(): Event[] {
  const { commits, earlier, main } = now();
  if (earlier !== "open") return [];
  const event = (name: string, more: () => Partial<World>): Event => ({
    ...{ name, by: "service" },
    run: () => set(more()),
  });
  const merge =
    (more: Partial<World> = {}) =>
    () => {
      const { commits: grown, id } = grow(now(), [
        main,
        Object.keys(commits)[1],
      ]);
      const ids = now().ids + 1;
      return {
        ...{ commits: grown, main: id, ids },
        earlier: "merged",
        ...more,
      } as const;
    };
  return [
    event("the step before is merged", merge()),
    event("the step before is merged, with conflicts", merge({ clash: true })),
    event("the step before is closed", () => ({ earlier: "closed" })),
  ];
}

// The owner clicks. The real engine has to accept it, because the page offers it.
const click = (
  name: string,
  request: Parameters<ReturnType<typeof createEngine>["handle"]>[0],
): Event => ({
  name: "the owner " + name,
  by: "owner",
  async run() {
    const { body, status } = await createEngine().handle(request);
    if (status !== 200)
      throw Error(`The page offers "${name}": ${JSON.stringify(body)}`);
  },
});

export function ofOwner(): Event[] {
  const { findings, pull, run } = now();
  const { dismissed, id, local, next, result, skipped, state } = run;
  if (dismissed)
    return toTryOf(run)
      ? [
          click("tried it", {
            ...{ type: "tried", id },
            check: run.checks!.at(-1)!.requestId,
          }),
        ]
      : [];
  const shown = showRun(run, undefined, countFindings(findings));
  const asks = askingBlock(run)?.block;
  const last = run.checks?.at(-1);
  const send = local?.sends?.at(-1)?.requestId;
  const secret = findings.find((f) => f.secret && !f.replacedAt);
  const left = next.local
    ? findings.filter((f) => f.toRead && !f.askedAt).map((f) => f.id)
    : toReadIn(run);
  const event = (name: string, run: () => void): Event => ({
    ...{ name: "the owner " + name, by: "owner", run },
  });
  return [
    ...(canStop(shown) ? [click("stops the task", { type: "stop", id })] : []),
    ...(canResume(shown)
      ? [click("chooses Resume", { type: "resume", id })]
      : []),
    ...(state.kind !== "waiting" && !run.seen
      ? [click("dismisses it", { type: "dismiss", id })]
      : []),
    ...(finalAnswer(shown)
      ? [
          click("writes to the author", {
            ...{ type: "reply", id, check: last!.requestId },
            text: "Change it.",
          }),
          click("wants another check", {
            ...{ type: "recheck", id, check: last!.requestId },
          }),
        ]
      : []),
    ...(asks
      ? [
          click("answers the agent", {
            ...{ type: "answer", id, block: asks.id, answers: ["This one."] },
          }),
          ...(canCheckAgain(asks, next.local)
            ? [
                click("says that nothing is left", {
                  ...{ type: "nothingLeft", id, block: asks.id },
                }),
              ]
            : []),
        ]
      : []),
    ...(shown.local?.unanswered && unansweredIn(findings, local).length
      ? [
          ...(next.fix && send
            ? [
                click("sends the findings again", {
                  type: "resend",
                  id,
                  send,
                }),
              ]
            : []),
          // Else the page asks for the secret first.
          ...(secret
            ? []
            : [
                click("goes on without the answers", {
                  type: "anyway",
                  id,
                  send,
                }),
              ]),
        ]
      : []),
    ...(state.kind === "waiting" && state.head
      ? [
          click("goes on with this commit", {
            ...{ type: "anyway", id, head: state.head },
          }),
        ]
      : []),
    ...(secret
      ? [
          click("replaced the secret", {
            ...{ type: "replaced", id, finding: secret.id },
          }),
        ]
      : []),
    ...(next.local?.stays && state.kind === "ready"
      ? [click("has the work", { type: "done", id })]
      : []),
    ...(canReview(run) && !isImproving(run)
      ? Object.keys(skipped?.reasons ?? {}).map((requestId) => {
          const place = next.review!.findIndex(
            (r) => r.requestId === requestId,
          );
          return click(`starts the skipped reviewer ${place + 1}`, {
            ...{ type: "review", id, requestId },
          });
        })
      : []),
    ...(left.length &&
    next.fix &&
    result &&
    !isImproving(run) &&
    !run.late &&
    state.kind !== "stopped"
      ? [
          click("wants the improvements", {
            type: "improve",
            id,
            findings: left,
          }),
        ]
      : []),
    ...(pull?.state === "OPEN"
      ? [
          event("merges the pull request", () => change({ state: "MERGED" })),
          event("closes the pull request", () => change({ state: "CLOSED" })),
          ...(pull.conflicts
            ? [
                event("solves the conflicts", () => {
                  push();
                  change({ conflicts: false });
                }),
              ]
            : []),
        ]
      : []),
    // Nobody but the owner opens it there.
    ...(!pull && !next.open && !next.local?.stays && now().head !== now().main
      ? [event("opens the pull request", open)]
      : []),
  ];
}

function ofSilence() {
  const { run } = now();
  return nobodyAnswers(
    [openBlock(run)?.block.later, run.checks?.at(-1)?.later],
    pass,
    () => {
      const engine = createEngine();
      return () => check(engine);
    },
  );
}

// Always in the same order, whichever agent started first.
export const eventsOf = (): Event[] =>
  (now().run.dismissed
    ? ofOwner()
    : [
        ...now().agents.flatMap(ofAgent),
        ...ofEarlier(),
        ...ofOwner(),
        ...ofSilence(),
        ...ofService(),
      ]
  ).sort((a, b) => (a.name < b.name ? -1 : 1));

// A small world for the tests that follow the stories of a task that needs no pull request:
// what its agent answers, the check of the Chief of Staff, and who completes the task. The
// engine that decides is the real one.
import {
  choicesFor,
  completionState,
  evaluationOf as evaluationOfResult,
  isCorrecting,
  isOver as hasEnded,
  seenAt,
} from "../shared/completions.ts";
import { covers } from "../shared/covers.ts";
import {
  type Completion,
  type CompletionEvent,
  type Ending,
  type Judgement,
} from "../shared/schema/completions.ts";
import { ideaJob } from "../shared/evaluations.ts";
import { receiveEnd, receiveJudge } from "./completions.ts";
import { type Context } from "./context.ts";
import * as base from "./forever.fixture.ts";
import * as team from "./forever-team.fixture.ts";
import { outagesFor, type Event } from "./forever-explore.fixture.ts";
import { correctGoal } from "./goals.ts";
import { isWorking } from "./forever-jobs.fixture.ts";
import { type Line } from "./forever-designs.fixture.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";

export type ResultKind = {
  name: string;
  // Its agent writes code, and found nothing to change.
  writes?: true;
  // The Chief of Staff completes the task after its check. Else the owner does.
  lead?: true;
  // Its agent evaluates an idea.
  idea?: true;
  // Its agent said its goal, and the owner can correct it.
  goal?: true;
  // Its agent works on another computer.
  elsewhere?: true;
};

export type ResultWorld = Omit<base.World, "run"> & {
  run?: base.World["run"];
  // The issue, and how many texts it had.
  issue: { open: boolean; text: number };
  comments: string[];
  // Other work on the task keeps it open.
  busy?: true;
  // As its kind.
  writes?: true;
  idea?: true;
};

export const now = () => base.now() as unknown as ResultWorld;
export const load = (world: ResultWorld) =>
  base.load(world as unknown as base.World);
const set = (more: Partial<ResultWorld>) => load({ ...now(), ...more });
const { at, pass, setAgent, strict } = base;

const id = base.runId;
export const result = (world = now()) => world.completions[0];

const get = (of: string) => now().completions.find((c) => c.id === of);
const change = (more: Partial<Completion>) =>
  set({ completions: [team.clean({ ...result(), ...more })] });
const isLast = (seen: Pick<Completion, "events">) =>
  result().events.length === seen.events.length;

// As `openCompletions` keeps them, without a file.
const completions = strict<Stores["completions"]>("completions", {
  get,
  list: () => now().completions,
  open: () => now().completions.filter((c) => !hasEnded(c)),
  note(
    _: string,
    seen: Pick<Completion, "events">,
    event: CompletionEvent,
    more?: Partial<Completion>,
  ) {
    if (!isLast(seen)) return false;
    change({
      ...{ ...more, events: [...result().events, event] },
      hold: undefined,
    });
    return true;
  },
  hold(_: string, seen: Pick<Completion, "events">, hold: Completion["hold"]) {
    if (isLast(seen)) change({ hold });
  },
  saveKey: () => {},
  wasAsked: () => true,
});

const known = base.stores;
const stores = strict<Stores>("stores", {
  pages: known.pages,
  ...{ workflows: known.workflows, projects: known.projects },
  ...{ bots: known.bots, plans: known.plans, limits: known.limits },
  ...{ quotas: known.quotas, roadmaps: known.roadmaps },
  splits: known.splits,
  ...{ lessons: known.lessons, bugTests: known.bugTests },
  ...{ garden: known.garden, branches: known.branches },
  ...{ compass: known.compass, merges: known.merges, local: known.local },
  ...{ talks: known.talks, written: known.written, designs: known.designs },
  ...{ checks: known.checks, team: known.team, completions },
});

const answers = <T>(value: () => T) => {
  if (now().outage === "code") throw Error("private");
  return value();
};
const issue = () => ({
  open: now().issue.open,
  digest: `text ${now().issue.text}`,
});
const link = (n: number) => `https://github.com/example/app/issues/1#c${n}`;

const services = strict<Services>("services", {
  ...{ disk: base.services.disk, git: base.services.git },
  computers: base.services.computers,
  unclear: undefined,
  limits: base.services.limits,
  ...{ orchestrators: base.services.orchestrators, updates: undefined },
  ...{ writtenTasks: base.services.writtenTasks, ways: undefined },
  readOutcomes: base.services.readOutcomes,
  readOpenPR: base.services.readOpenPR,
  readTaskState: async () =>
    answers(() => ({ state: issue().open ? "open" : "complete" })),
  readTaskToClose: async () => answers(issue),
  readTaskComments: async () =>
    answers(() =>
      now().comments.map((body, i) => ({
        ...{ body, url: link(i), by: "sample-owner" },
      })),
    ),
  readCommenter: async () =>
    answers(() => ({ account: "sample-owner", audience: "private" })),
  readTasks: async () => answers(() => []),
  commentTask: async (_: string, body: string) =>
    answers(() => {
      set({ comments: [...now().comments, body] });
      return link(now().comments.length - 1);
    }),
  // Somebody in the project wrote it.
  whyClick: async () => answers(() => undefined),
  closeTask: async () =>
    answers(() => set({ issue: { ...now().issue, open: false } })),
  settleClosing: () => {},
  readOpenPRs: async () => answers(() => []),
});

export const createEngine = () =>
  base.createEngine({
    ...{ stores, services },
    // As the overview saw it at this check.
    lastSeen: (agentId) => {
      const agent = base.catalog().agents.find((a) => a.id === agentId);
      return agent && { agent, at: now().now };
    },
  });

export const check = (engine = createEngine()) => base.check(engine);

export function begin(kind: ResultKind) {
  base.begin({
    ...{ name: kind.name, final: kind.lead ? "lead" : "you" },
    elsewhere: kind.elsewhere,
  });
  const { launches, run } = now();
  set({
    run: kind.writes ? run : undefined,
    launches: launches.map((l) =>
      kind.writes ? l : { ...l, profile: kind.idea ? ideaJob : "investigator" },
    ),
    ...{ issue: { open: true, text: 1 }, comments: [] },
    ...{ writes: kind.writes, idea: kind.idea },
    completions: [
      {
        ...{ id, projectId: team.projectId, taskId: "example/app#1" },
        ...{ title: "A task", createdAt: at(), events: [] },
        ...(kind.goal && {
          goals: [
            { at: at(), goal: "One.", excluded: "Two.", check: "Three." },
          ],
        }),
      },
    ],
  });
}

// Its workflow goes on with the code, or says itself why it stopped. That has its own tests.
const goesOn = ({ completions, run }: ResultWorld) =>
  !!run &&
  !completions[0].events.length &&
  !(run.state.kind === "waiting" && run.state.step === "code");

export const isOver = (world: ResultWorld) =>
  hasEnded(result(world)) || goesOn(world);

// The page asks the owner, or its agent waits in its tool.
export const waitsForOwner = (world = now()) => {
  const value = result(world);
  return (
    // Its first turn is the one of any agent, and nobody waits for it here.
    !value.events.length ||
    isOver(world) ||
    !!value.hold?.you ||
    ["asks", "evaluated", "kept", "question", "silent", "stopped"].includes(
      completionState(value).kind,
    ) ||
    world.agents.some((a) => a.status === "waiting")
  );
};

const context = () =>
  ({
    ...{ completions, projects: stores.projects, checks: stores.checks },
    ...{ workflows: stores.workflows, workflowEngine: createEngine() },
    directory: async () => base.catalog(),
  }) as unknown as Context;

const over = (row: base.Row, more: Partial<base.Row> = {}) =>
  setAgent(row.id, {
    ...{ status: "done", completed: true, said: "Done.", asks: undefined },
    ...more,
  });

// Ducky can refuse an answer that comes too late, and the agent ends then.
async function tells(row: base.Row, value: Ending) {
  await receiveEnd(context(), id, value);
  over(row);
}
async function judges(row: base.Row, value: Judgement) {
  await receiveJudge(context(), { id, requestId: row.job }, value);
  over(row);
}

const evaluationOf = (decision: "do" | "dont"): Ending => {
  const line = { state: "none", note: "Nothing." } as const;
  return {
    ...{ answer: "evaluated", decision, reason: "Because." },
    ...{ principles: line, goal: line, details: "The numbers." },
    test: { state: decision === "do" ? "yes" : "no", note: "10 of 10." },
    proofs: [{ how: "measured", what: "A test." }],
  };
};

type Deeds = Record<string, () => void | Promise<void>>;

function jobOf(row: base.Row): [who: string, does: Deeds] {
  const reason = "Because.";
  const ask = { because: "scope", question: "Which one?" } as const;
  if (row.launchId === id)
    return [
      "the agent",
      {
        ...(now().idea
          ? {
              "says to do it": () => tells(row, evaluationOf("do")),
              "says not to do it": () => tells(row, evaluationOf("dont")),
            }
          : {
              "gives its result": () =>
                tells(row, { answer: "finished", result: "Nothing to do." }),
            }),
        "asks the owner": () =>
          tells(row, { answer: "ask", ...ask, recommend: "This one." }),
        ...(now().writes && {
          "writes code": () => {
            base.commit();
            over(row);
          },
        }),
      },
    ];
  if (
    result().events.some(
      (e) => e.kind === "checking" && e.requestId === row.job,
    )
  )
    return [
      "the Chief of Staff, checking the result,",
      {
        "says that it is complete": () =>
          judges(row, { answer: "complete", reason }),
        "sends it back": () => judges(row, { answer: "back", reason }),
        "keeps the task open": () => judges(row, { answer: "keep", reason }),
        "asks the owner": () =>
          judges(row, {
            ...{ answer: "ask", reason, ...ask },
            recommend: { do: "complete" },
          }),
      },
    ];
  return ["the Chief of Staff, reading the task,", {}];
}

function ofAgent(row: base.Row): Event[] {
  const [who, does] = jobOf(row);
  const works = () =>
    setAgent(row.id, { status: "running", completed: false, asks: undefined });
  const owner = (name: string): Event[] => [{ name, by: "owner", run: works }];
  if (row.status === "waiting")
    return owner(`the owner answers ${who} in the tool`);
  if (row.status !== "running")
    return who === "the agent" && completionState(result()).kind === "question"
      ? owner("the owner writes to the agent in the tool")
      : [];
  const event = (what: string, run: Event["run"], trouble?: true): Event => ({
    ...{ name: `${who} ${what}`, by: "agent", run, trouble },
  });
  return [
    ...Object.entries(does).map(([what, run]) => event(what, run)),
    event("ends with nothing", () => over(row), true),
    event(
      "fails",
      () => over(row, { status: "failed", completed: false }),
      true,
    ),
    event(
      "ends, and nobody can tell how",
      () => over(row, { completed: null }),
      true,
    ),
    event(
      "waits for a permission",
      () => setAgent(row.id, { status: "waiting" }),
      true,
    ),
  ];
}

const click = (
  name: string,
  request: () => Parameters<
    ReturnType<typeof createEngine>["completions"]["handle"]
  >[0],
): Event => ({
  ...{ name: "the owner " + name, by: "owner" },
  async run() {
    const { body, status } = await createEngine().completions.handle(request());
    if (status !== 200) throw Error(JSON.stringify(body));
  },
});

// The page offers it while its agent is at the code.
function ofGoal(): Event[] {
  const { completions: known, launches, run } = now();
  const [value] = known;
  const { goals } = value;
  const last = value.events.at(-1);
  const isGiven =
    last?.kind === "sent" &&
    !!last.about &&
    launches.some((l) => l.requestId === last.requestId);
  if (
    !goals ||
    !(run?.state.kind === "waiting" && run.state.step === "code") ||
    (last && last.kind !== "answered" && !isGiven)
  )
    return [];
  return [
    {
      ...{ name: "the owner corrects the goal", by: "owner" },
      async run() {
        const { body, status } = await correctGoal(context(), {
          ...{ id, at: goals.at(-1)!.at, text: `Not this ${at()}.` },
        });
        if (status !== 200) throw Error(JSON.stringify(body));
      },
    },
  ];
}

function ofOwner(): Event[] {
  const value = result();
  if (!value.events.length) return ofGoal();
  const can = choicesFor(value);
  const seen = { id, at: seenAt(value) };
  return [
    ...(can.complete
      ? [
          click("completes the task", () => ({
            ...{ type: "complete", ...seen, comment: "Nothing to do." },
          })),
        ]
      : []),
    ...(can.send
      ? [
          click("sends an answer", () => ({
            ...{ type: "send", ...seen, text: "This one." },
          })),
        ]
      : []),
    ...ofGoal(),
    ...(can.leave
      ? [click("leaves the task open", () => ({ type: "leave", ...seen }))]
      : []),
    ...(can.stop ? [click("stops it", () => ({ type: "stop", ...seen }))] : []),
    ...(can.resume
      ? [click("chooses Resume", () => ({ type: "resume", ...seen }))]
      : []),
  ];
}

const eventsOf = (): Event[] => {
  const surprise = (name: string, run: Event["run"]): Event => ({
    ...{ name, by: "surprise", run },
  });
  if (isOver(now())) return [];
  return [
    ...now().agents.flatMap(ofAgent),
    ...ofOwner(),
    ...(now().issue.open
      ? [
          surprise("somebody completes the task on its page", () =>
            set({ issue: { ...now().issue, open: false } }),
          ),
          surprise("the text of the task changes", () =>
            set({ issue: { open: true, text: now().issue.text + 1 } }),
          ),
        ]
      : []),
    ...outagesFor(now().kind).map(([outage, name]) =>
      surprise(name, async () => {
        set({ outage: outage as ResultWorld["outage"] });
        for (let i = 0; i < 2; i++) {
          await check();
          pass(3);
        }
        set(base.other.ended());
      }),
    ),
  ].sort((a, b) => (a.name < b.name ? -1 : 1));
};

function keyOf(world = now()) {
  const value = result(world);
  if (isOver(world)) return JSON.stringify(["over"]);
  const { events, hold } = value;
  const last = events.at(-1);
  const isStarted = (requestId?: string) =>
    world.launches.some((l) => l.requestId === requestId);
  const since = events.findLastIndex((e) =>
    ["finished", "resumed"].includes(e.kind),
  );
  const read = events.findLast(
    (e) => (e.kind === "checking" || e.kind === "asked") && !!e.digest,
  );
  const lastOf = (kind: "sent" | "checking") =>
    events.findLast((e) => e.kind === kind) as
      { requestId: string } | undefined;
  const [sent, asked] = [lastOf("sent"), lastOf("checking")];
  const jobOf = (job: string) =>
    job === id
      ? "first"
      : job === sent?.requestId
        ? "sent"
        : job === asked?.requestId
          ? "check"
          : events.some((e) => "requestId" in e && e.requestId === job)
            ? "old"
            : "other";
  return JSON.stringify({
    ...{ state: completionState(value).kind, last: last?.kind },
    corrects: isCorrecting(value),
    decided: evaluationOfResult(value)?.decision,
    problem: "problem" in completionState(value),
    left: "left" in completionState(value),
    answer: last?.kind === "judged" && last.answer,
    sent: [isStarted(sent?.requestId), isStarted(asked?.requestId)],
    back: Math.min(
      events.filter((e) => e.kind === "sent" && e.by === "check").length,
      2,
    ),
    judged: Math.min(
      events.slice(since + 1).filter((e) => e.kind === "checking").length,
      6,
    ),
    result: events.some((e) => e.kind === "finished"),
    approved: events.findLast((e) => ["approved", "judged"].includes(e.kind))
      ?.kind,
    closing: events.some((e) => e.kind === "closing"),
    read:
      read && "digest" in read && read.digest === `text ${world.issue.text}`,
    hold: hold && [hold.you, hold.busy, hold.rested, hold.clean],
    ...{ issue: world.issue.open, comments: world.comments.length },
    ...{ code: world.head !== world.main, run: world.run?.state.kind },
    dismissed: world.run?.dismissed,
    talked: world.launches.some((l) => l.profile === "task-lead"),
    agents: world.agents.flatMap((a) => {
      const job = jobOf(a.job);
      return a.launchId === id || isWorking(a) || !/^o(ld|ther)/.test(job)
        ? [[a.launchId === id, job, a.status, a.completed]]
        : [];
    }),
  });
}

export const rules = {
  ...{ now, load, pass, check, keyOf, eventsOf },
  restart() {
    const engine = createEngine();
    return () => check(engine);
  },
  startsOf: ({ comments, launches }: ResultWorld) =>
    launches.length + comments.length,
  endOf: (world: ResultWorld) =>
    isOver(world) ? (result(world).events.at(-1)?.kind ?? "code") : undefined,
};

type Reached = Line<ResultWorld>;

const happened = (kind: CompletionEvent["kind"]) => (world: ResultWorld) =>
  result(world).events.some((e) => e.kind === kind);

export const resultEvents = covers<CompletionEvent["kind"]>()({
  finished: happened("finished"),
  evaluated: happened("evaluated"),
  left: happened("left"),
  question: happened("question"),
  silent: happened("silent"),
  sent: happened("sent"),
  checking: happened("checking"),
  judged: happened("judged"),
  asked: happened("asked"),
  answered: happened("answered"),
  approved: happened("approved"),
  closing: happened("closing"),
  completed: happened("completed"),
  stopped: happened("stopped"),
  resumed: happened("resumed"),
  over: happened("over"),
} satisfies Record<CompletionEvent["kind"], Reached>);

export const judgements = covers<Judgement["answer"]>()({
  complete: "says that it is complete",
  back: "sends it back",
  keep: "keeps the task open",
  ask: "checking the result, asks the owner",
} satisfies Record<Judgement["answer"], Reached>);

// Its agent got the correction of its goal. `goals-overdue.test.ts` has the other ends.
const corrections = {
  given: ({ completions: [{ events }], launches }) =>
    events.some(
      (e) =>
        e.kind === "sent" &&
        !!e.about &&
        launches.some((l) => l.requestId === e.requestId),
    ),
} satisfies Record<string, Reached>;

export const lines = { resultEvents, judgements, corrections } as Record<
  string,
  Record<string, Reached>
>;

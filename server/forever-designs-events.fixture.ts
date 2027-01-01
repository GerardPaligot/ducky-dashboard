// Every answer and every change that can come in the world of `forever-designs.fixture.ts`.
import { isOpen, opinionMessage } from "../shared/designs.ts";
import { openBlock } from "../shared/blocked.ts";
import {
  type DesignRequest,
  type DesignVerdict,
} from "../shared/schema/designs.ts";
import { receiveAnswer } from "./blocks.ts";
import { type Context } from "./context.ts";
import { receiveDesignVerdict } from "./design-checks.ts";
import * as base from "./forever.fixture.ts";
import {
  challenge,
  check,
  createEngines,
  design,
  designId,
  isOver,
  keyOf,
  load,
  now,
  set,
  stores,
  type DesignWorld,
} from "./forever-designs.fixture.ts";
import { nobodyAnswers } from "./forever-late.fixture.ts";
import { outagesFor, type Event } from "./forever-explore.fixture.ts";

const { pass, setAgent } = base;

const context = () =>
  ({
    ...{ designs: stores.designs, projects: stores.projects },
    ...{ bots: stores.bots, checks: stores.checks, roadmaps: stores.roadmaps },
    ...{ splits: stores.splits, workflows: stores.workflows },
    ...createEngines(),
    directory: async () => base.catalog(),
  }) as unknown as Context;

const over = (row: base.Row, more: Partial<base.Row> = {}) =>
  setAgent(row.id, {
    ...{ status: "done", completed: true, said: "Done.", asks: undefined },
    ...more,
  });

const write = () => {
  const texts = now().texts + 1;
  set({ texts, file: texts });
};

// What the Chief of Staff sends, through the real route.
async function answers(row: base.Row, verdict: Partial<DesignVerdict>) {
  const words = { reason: "Because.", decisions: [] };
  const { body, status } = await receiveDesignVerdict(
    context(),
    { designId, checkId: row.job },
    { ...words, version: `v${now().file}`, ...verdict } as DesignVerdict,
  );
  // It changed meanwhile, or the changes are used up. The agent ends then without an answer.
  if (![200, 401, 409].includes(status)) throw Error(JSON.stringify(body));
  over(row);
}

async function unblocks(row: base.Row, answer: "answer" | "ask") {
  const given = { question: "Which one?", message: "This one." };
  await receiveAnswer(
    context(),
    { runId: design().build.requestId, blockId: row.job },
    {
      answers: [
        answer === "ask"
          ? { ...given, answer, because: "scope", reason: "Because." }
          : { ...given, answer, reason: "Because." },
      ],
    },
  );
  over(row);
}

type Deeds = Record<string, () => void | Promise<void>>;

// Who an agent is, and what it can give.
function jobOf(row: base.Row): [who: string, does: Deeds] {
  const { launches } = now();
  const { build, checks = [], blocks = [] } = design();
  const launch = launches.find((l) => l.requestId === row.launchId);
  if (checks.some((c) => c.id === row.job))
    return [
      "the Chief of Staff, reading the design,",
      {
        "approves it": () => answers(row, { answer: "approve" }),
        "asks for a change": () =>
          answers(row, { answer: "change", message: "Change it." }),
        "asks the owner": () =>
          answers(row, {
            ...{ answer: "ask", because: "scope", question: "Which one?" },
            recommend:
              now().kind.lead === "later"
                ? { do: "send", message: "Change it." }
                : { do: "approve" },
          } as Partial<DesignVerdict>),
      },
    ];
  if (blocks.some((b) => b.id === row.job))
    return [
      "the Chief of Staff, asked by the Architect,",
      {
        "answers it": () => unblocks(row, "answer"),
        "leaves it to the owner": () => unblocks(row, "ask"),
      },
    ];
  if (launch?.profile === "architect")
    return [
      "the Architect",
      {
        "writes the design": () => {
          write();
          over(row);
        },
      },
    ];
  if (launch?.profile === "challenger")
    return [
      "who gives a second opinion",
      {
        "writes it": () => {
          set({ heard: 1 });
          over(row);
        },
      },
    ];
  if (row.launchId === build.requestId)
    return [
      "the builder",
      {
        "writes the code": () => set({ isBuilt: true }),
        "says that the design cannot work": () =>
          over(row, { said: "The design cannot work: It is wrong." }),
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
  if (row.status !== "running") {
    // What nobody asked for goes on in the tool.
    const isStuck = who === "the builder" && !!now().view?.stuck;
    return isStuck ||
      (who === "the Architect" && now().view?.state.kind === "missing")
      ? owner(`the owner writes to ${who} in the tool`)
      : [];
  }
  const event = (what: string, run: Event["run"], trouble?: true): Event => ({
    ...{ name: `${who} ${what}`, by: "agent", run, trouble },
  });
  const asks = {
    ...{ id: "q" + (now().ids + 1), questions: ["Which one?"] },
    text: "Which one?",
  };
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
    ...(now().kind.answers && who === "the Architect"
      ? [
          event(
            "asks inside its turn",
            () => {
              base.newId();
              setAgent(row.id, { status: "waiting", asks });
            },
            true,
          ),
        ]
      : []),
  ];
}

// The page offers it, but the worktree or a tool can hold it back, and then it says why.
const click = (name: string, request: () => DesignRequest): Event => ({
  ...{ name: "the owner " + name, by: "owner" },
  async run() {
    const { body, status } =
      await createEngines().designEngine.handle(request());
    if (![200, 409, 502].includes(status)) throw Error(JSON.stringify(body));
  },
});

function ofOwner(): Event[] {
  const { file, heard, kind, view } = now();
  if (!view) return [];
  const { build, opinions = [], blocks } = design();
  const { opinion, state } = view;
  const id = designId;
  const version = `v${file}`;
  const open = isOpen({ state });
  const asking = openBlock({ blocks });
  return [
    ...(open || view.stuck === undefined
      ? [click("stops the design", () => ({ type: "stop", id }))]
      : []),
    ...(open && state.kind !== "working" && opinion?.state?.kind !== "working"
      ? [
          ...(file
            ? [
                click("approves it", () => ({ type: "approve", id, version })),
                click("asks for a change", () => ({
                  ...{ type: "change", id, requestId: base.newId(), version },
                  text: "Change it.",
                })),
              ]
            : []),
          click("skips the design", () => ({ type: "skip", id })),
          ...(kind.opinion && state.kind === "review" && !opinions.length
            ? [
                click("asks for a second opinion", () => ({
                  ...{ type: "challenge", id },
                  request: challenge(version) as never,
                })),
              ]
            : []),
          ...(heard && opinion && !opinion.sentAt
            ? [
                click("sends the second opinion", () => ({
                  ...{ type: "send", id, requestId: base.newId() },
                  version: `v${heard}`,
                  message: opinionMessage(design().path, opinions.at(-1)!.path),
                })),
              ]
            : []),
        ]
      : []),
    ...(asking?.state.kind === "asks" && "asks" in state
      ? [
          {
            ...{
              name: "the owner answers the Architect",
              by: "owner" as const,
            },
            async run() {
              const { body, status } =
                await createEngines().workflowEngine.handle({
                  ...{ type: "answer", id: build.requestId },
                  ...{ block: asking.block.id, answers: ["This one."] },
                });
              if (status !== 200) throw Error(JSON.stringify(body));
            },
          },
        ]
      : []),
  ];
}

function ofSilence() {
  const { blocks, checks, later } = design();
  return nobodyAnswers(
    [later, openBlock({ blocks })?.block.later, checks?.at(-1)?.later],
    pass,
    () => {
      const engines = createEngines();
      return () => check(engines);
    },
  );
}

export const eventsOf = (): Event[] =>
  isOver(now())
    ? []
    : [
        ...now().agents.flatMap(ofAgent),
        ...ofOwner(),
        ...ofSilence(),
        ...(now().file
          ? [
              {
                ...{
                  name: "somebody changes the file",
                  by: "surprise" as const,
                },
                run: write,
              },
            ]
          : []),
        ...outagesFor(now().kind).map(([outage, name]): Event => ({
          ...{ name, by: "surprise" },
          async run() {
            set({ outage: outage as DesignWorld["outage"] });
            for (let i = 0; i < 2; i++) {
              await check();
              pass(3);
            }
            set(base.other.ended());
          },
        })),
      ].sort((a, b) => (a.name < b.name ? -1 : 1));

export const rules = {
  ...{ now, load, pass, check, keyOf, eventsOf },
  restart() {
    const engines = createEngines();
    return () => check(engines);
  },
  startsOf: ({ launches }: DesignWorld) => launches.length,
  endOf: (world: DesignWorld) =>
    isOver(world) ? (design(world).end?.kind ?? "built") : undefined,
};

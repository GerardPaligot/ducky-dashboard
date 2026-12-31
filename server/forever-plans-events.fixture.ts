// Every answer and every change that can come in the world of `forever-plans.fixture.ts`.
import { randomUUID } from "node:crypto";
import { isOver, needsOwner, topicOf } from "../shared/roadmaps.ts";
import { type Roadmap, type Step } from "../shared/schema/roadmaps.ts";
import { projectId, uuid } from "./forever-team.fixture.ts";
import { at, pass, type Row, other } from "./forever.fixture.ts";
import { outagesFor, type Event } from "./forever-explore.fixture.ts";
import {
  agentOf,
  check,
  createEngine,
  hire,
  keyOf,
  kindOf,
  lifeOf,
  load,
  now,
  planId,
  plansOf,
  runningOf,
  save,
  set,
  setLife,
  type PlanWorld,
  type Pull,
} from "./forever-plans.fixture.ts";

const works = ({ status }: Row) => ["running", "waiting"].includes(status);

const changeAgent = (id: string, more: Partial<Row>) =>
  set({
    agents: now().agents.map((a) =>
      a.id === "agent-" + id ? { ...a, updatedAt: at(), ...more } : a,
    ),
  });

const ends = (id: string, completed: boolean | null = true) =>
  changeAgent(id, { status: "done", completed });

const opens = (id: string) => {
  const ids = now().ids + 1;
  set({ ids });
  setLife(id, { pull: { number: ids, state: "OPEN" } });
};

type Deed = [what: string, does: () => void, more?: Partial<Event>];

function ofStep(step: Step, plan: Roadmap): Event[] {
  const id = step.launch.requestId;
  const use = kindOf(step);
  const { back, design, end, pull, run } = lifeOf(id);
  const agent = agentOf(id);
  const name = step.title.toLowerCase();
  const deeds: Deed[] = [];
  const owner = { by: "owner" as const };
  const service = { by: "service" as const };
  const trouble = { trouble: true as const };
  const build = () => {
    setLife(id, { design: undefined, run: "code" });
    hire(id);
  };
  if (design === "working")
    deeds.push(
      [
        "has a design for the Chief of Staff",
        () => setLife(id, { design: "lead" }),
      ],
      ["has a design for the owner", () => setLife(id, { design: "you" })],
    );
  if (design === "lead" || design === "you")
    deeds.push([
      "has an approved design",
      build,
      design === "you" ? owner : service,
    ]);
  if (design === "you")
    deeds.push([
      "loses its design, because the owner stops it",
      () => setLife(id, { design: "stopped" }),
      owner,
    ]);
  if (agent?.status === "waiting")
    deeds.push([
      "gets the answer of the owner in the tool",
      () => changeAgent(id, { status: "running" }),
      owner,
    ]);
  if (agent?.status === "running") {
    deeds.push([
      "waits for a permission",
      () => changeAgent(id, { status: "waiting" }),
      trouble,
    ]);
    if (use === "alone") {
      deeds.push(
        ["ends", () => ends(id)],
        [
          "opens a pull request and ends",
          () => {
            opens(id);
            ends(id);
          },
        ],
        [
          "fails",
          () => changeAgent(id, { status: "failed", completed: false }),
          trouble,
        ],
        ["ends, and nobody can tell how", () => ends(id, null), trouble],
      );
      if (now().kind.told)
        deeds.push(
          [
            "finds nothing to change",
            () => {
              setLife(id, { end: "open" });
              ends(id);
            },
          ],
          [
            "asks the owner",
            () => {
              setLife(id, { end: "asks" });
              ends(id);
            },
          ],
        );
    }
  }
  if (end === "open" && agent && !works(agent))
    deeds.push(
      [
        "has a complete result",
        () => setLife(id, { end: "finished" }),
        service,
      ],
      [
        "gets its result back",
        () => changeAgent(id, { status: "running", completed: false }),
        service,
      ],
    );
  if (end === "asks")
    deeds.push([
      "gets the answer of the owner",
      () => {
        setLife(id, { end: "open" });
        changeAgent(id, { status: "running", completed: false });
      },
      owner,
    ]);
  if (run === "code" && !back) {
    deeds.push(
      [
        "has code for its bots",
        () => {
          ends(id);
          if (use !== "here") opens(id);
          setLife(id, { run: "review", commit: true });
        },
      ],
      [
        "changed nothing",
        () => {
          ends(id);
          setLife(id, { run: "over" });
        },
      ],
    );
    if (use === "design")
      deeds.push([
        "says that its design cannot work",
        () => {
          ends(id);
          setLife(id, { back: "working" });
        },
      ]);
  }
  if (back)
    deeds.push(
      [
        "has its design again",
        () => {
          setLife(id, { back: undefined });
          // The builder gets the new version in a message.
          const code = now().launches.find((l) => l.requestId === id)!;
          const ids = now().ids + 1;
          const message = {
            ...{ ...code, requestId: uuid(2000 + ids), createdAt: at() },
            ...{ agentId: undefined, existingAgentId: "agent-" + id },
          };
          set({ ids, launches: [...now().launches, message] });
          changeAgent(id, { status: "running", completed: false });
        },
        back === "you" ? owner : service,
      ],
      ...(back === "you"
        ? []
        : [
            [
              "has a changed design for the owner",
              () => setLife(id, { back: "you" }),
              service,
            ] as Deed,
          ]),
    );
  if (run === "code" || run === "review")
    deeds.push(
      [
        "has a workflow that stops",
        () => setLife(id, { run: "stopped" }),
        service,
      ],
      ["has a workflow that asks", () => setLife(id, { run: "you" }), service],
    );
  if (run === "review")
    deeds.push(
      ["is ready", () => setLife(id, { run: "ready" }), service],
      [
        "has a final check that asks",
        () => setLife(id, { run: "asks" }),
        service,
      ],
    );
  if (run === "stopped" || run === "you" || run === "asks")
    deeds.push([
      "goes on after the owner looked at its workflow",
      () => setLife(id, { run: lifeOf(id).commit ? "review" : "code" }),
      owner,
    ]);
  if (run === "stopped")
    deeds.push([
      "loses its workflow, because the owner dismisses it",
      () => {
        ends(id, false);
        setLife(id, { run: "over" });
      },
      owner,
    ]);
  if (use === "here" && run === "ready")
    deeds.push([
      "is merged on this Mac by the owner",
      () => setLife(id, { run: "over" }),
      owner,
    ]);
  const setPull = (state: Pull["state"]) =>
    setLife(id, {
      pull: { ...pull!, state },
      run: run && (state === "OPEN" ? "ready" : "over"),
    });
  if (pull?.state === "OPEN")
    deeds.push(
      ["is merged by the owner", () => setPull("MERGED"), owner],
      [
        "has a pull request that the owner closes",
        () => setPull("CLOSED"),
        owner,
      ],
    );
  if (pull?.state === "CLOSED")
    deeds.push([
      "has its pull request open again",
      () => setPull("OPEN"),
      owner,
    ]);
  if (!pull && agent && !works(agent) && use !== "here" && !back)
    deeds.push(["gets a pull request from the owner", () => opens(id), owner]);
  // The page offers these for each step that needs the owner. Ducky can refuse one, because its
  // agent works again.
  if (needsOwner(step.state))
    for (const [type, what] of [
      ["retry", "is tried again by the owner"],
      ["leave", "is left out by the owner"],
    ] as const)
      deeds.push([
        what,
        () => createEngine().answers.solve(type, plan.id, id) as never,
        owner,
      ]);
  if (step.state.kind === "stopped" && step.state.lost)
    deeds.push([
      "goes on without the other plan, because the owner says so",
      () => void createEngine().answers.goOnWithout(plan.id, id),
      owner,
    ]);
  return deeds.map(([what, run, more]) => ({
    ...{ name: `${name} ${what}`, by: "agent" as const, run },
    ...more,
  }));
}

// The Chief of Staff proposes it and the owner approves it, while the steps go on.
async function approveVersion(
  plan: Roadmap,
  change: (waiting: Step[]) => Step[],
) {
  const { answers, preparing } = createEngine();
  const { fixedIn, versionOf } = preparing;
  const fixed = fixedIn(plan);
  const next: Roadmap = {
    ...{ ...plan, id: randomUUID(), movedAt: undefined, version: "" },
    topic: topicOf(plan),
    state: { kind: "proposed", revises: plan.id },
    steps: change(plan.steps.filter((s) => !fixed.includes(s))),
  };
  next.version = versionOf(next, fixed);
  set({ roadmaps: [...now().roadmaps, next] });
  const { body, status } = await answers.approve(next.id, next.version);
  if (status !== 200) throw Error(JSON.stringify(body));
}

const owner = (name: string, run: Event["run"]): Event => ({
  ...{ name: "the owner " + name, by: "owner", run },
});

// Whether a step of the other plan waits for this one.
const isAwaited = (plan: Roadmap, { key }: Step) =>
  runningOf().some((r) =>
    r.steps.some((s) =>
      s.afterPlans?.some((a) => a.plan === topicOf(plan) && a.step === key),
    ),
  );

function ofPlan(plan: Roadmap): Event[] {
  const which = topicOf(plan) === planId ? "the plan" : "the other plan";
  const { preparing } = createEngine();
  const { isRead, loseWaits } = preparing.between;
  if (plan.dismissed) return [];
  if (plan.state.kind !== "running")
    return [
      owner(`dismisses ${which}`, () => {
        if (isRead(plan)) save({ ...plan, dismissed: true });
        else set({ roadmaps: now().roadmaps.filter((r) => r !== plan) });
        loseWaits(projectId, plan);
      }),
    ];
  const fixed = preparing.fixedIn(plan);
  const free = plan.steps.filter((s) => !fixed.includes(s));
  const version = (
    name: string,
    change: Parameters<typeof approveVersion>[1],
  ) =>
    owner(
      `approves a version ${which === "the plan" ? "" : `of ${which} `}${name}`,
      () => approveVersion(plan, change),
    );
  const awaited = free.find((s) => isAwaited(plan, s));
  return [
    ...plan.steps
      .filter((s) => !isOver(s.state))
      .flatMap((s) => ofStep(s, plan)),
    owner(`stops ${which}`, () => {
      save({ ...plan, state: { kind: "stopped", at: at() } });
      loseWaits(projectId);
    }),
    ...(free.some((s) => s.after.length || s.afterPlans)
      ? [
          version("whose steps wait for nothing", (all) =>
            all.map((s) => ({ ...s, after: [], afterPlans: undefined })),
          ),
        ]
      : []),
    ...(free.length > 1
      ? [
          version("without the next step", ([gone, ...all]) =>
            all.map((s) => ({
              ...s,
              after: s.after.filter((a) => a.step !== gone.key),
            })),
          ),
        ]
      : []),
    // Its task stays, but the other plan waits for a step that is not there any more.
    ...(awaited
      ? [
          version("without the step that is waited for", (all) =>
            all.map((s) => ({
              ...s,
              key: s === awaited ? s.key + "-again" : s.key,
            })),
          ),
        ]
      : []),
  ];
}

export function eventsOf(): Event[] {
  const running = runningOf();
  if (!running.length) return [];
  return [
    ...plansOf().flatMap(ofPlan),
    now().gone
      ? owner("repairs the project", () => set({ gone: undefined }))
      : {
          ...{
            name: "the project is not there any more",
            by: "surprise" as const,
          },
          run: () => set({ gone: now().now }),
        },
    ...(running.some((r) => r.steps.some((s) => s.state.kind === "waiting"))
      ? [
          {
            ...{ name: "nothing happens for 15 days", by: "surprise" as const },
            run: () => pass(15 * 24 * 60),
          },
        ]
      : []),
    ...outagesFor(now().kind).map(([outage, name]): Event => ({
      ...{ name, by: "surprise" },
      async run() {
        set({ outage: outage as PlanWorld["outage"] });
        for (let i = 0; i < 2; i++) {
          await check();
          pass(3);
        }
        set(other.ended());
      },
    })),
  ].sort((a, b) => (a.name < b.name ? -1 : 1));
}

export const rules = {
  ...{ now, load, pass, check, keyOf, eventsOf },
  restart() {
    const engine = createEngine();
    return () => check(engine);
  },
  // How often a design comes back has a limit in the engine of the designs.
  startsOf: ({ launches }: PlanWorld) =>
    launches.filter((l) => !l.existingAgentId).length,
  endOf: (world: PlanWorld) => {
    return runningOf(world).length
      ? undefined
      : plansOf(world)
          .flatMap((r) => [r.state.kind, ...r.steps.map((s) => s.state.kind)])
          .join();
  },
};

// Every answer and every change that can come in the world of `forever-plans.fixture.ts`.
import { randomUUID } from "node:crypto";
import { isOver, needsOwner } from "../shared/roadmaps.ts";
import { type Roadmap, type Step } from "../shared/schema/roadmaps.ts";
import { at, pass, uuid, type Row } from "./forever.fixture.ts";
import { type Event } from "./forever-explore.fixture.ts";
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
  planOf,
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

function ofStep(step: Step): Event[] {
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
        () => createEngine().answers.solve(type, planOf().id, id) as never,
        owner,
      ]);
  return deeds.map(([what, run, more]) => ({
    ...{ name: `${name} ${what}`, by: "agent" as const, run },
    ...more,
  }));
}

// The Chief of Staff proposes it and the owner approves it, while the steps go on.
async function approveVersion(change: (waiting: Step[]) => Step[]) {
  const { answers, preparing } = createEngine();
  const { fixedIn, versionOf } = preparing;
  const plan = planOf();
  const fixed = fixedIn(plan);
  const next: Roadmap = {
    ...{ ...plan, id: randomUUID(), movedAt: undefined, version: "" },
    state: { kind: "proposed", revises: plan.id },
    steps: change(plan.steps.filter((s) => !fixed.includes(s))),
  };
  next.version = versionOf(next, fixed);
  set({ roadmaps: [...now().roadmaps, next] });
  const { body, status } = await answers.approve(next.id, next.version);
  if (status !== 200) throw Error(JSON.stringify(body));
}

const outages = {
  code: "the code service does not answer for some minutes",
  tool: "the agent tool does not answer for some minutes",
  places: "there is no free place for some minutes",
  switch: "Start planned agents is off for some minutes",
};

export function eventsOf(): Event[] {
  const plan = planOf();
  if (plan.state.kind !== "running") return [];
  const { preparing } = createEngine();
  const fixed = preparing.fixedIn(plan);
  const free = plan.steps.filter((s) => !fixed.includes(s));
  const owner = (name: string, run: Event["run"]): Event => ({
    ...{ name: "the owner " + name, by: "owner", run },
  });
  return [
    ...plan.steps.filter((s) => !isOver(s.state)).flatMap(ofStep),
    owner("stops the plan", () =>
      save({ ...planOf(), state: { kind: "stopped", at: at() } }),
    ),
    ...(free.some((s) => s.after.length)
      ? [
          owner("approves a version whose steps wait for nothing", () =>
            approveVersion((all) => all.map((s) => ({ ...s, after: [] }))),
          ),
        ]
      : []),
    ...(free.length > 1
      ? [
          owner("approves a version without the next step", () =>
            approveVersion(([gone, ...all]) =>
              all.map((s) => ({
                ...s,
                after: s.after.filter((a) => a.step !== gone.key),
              })),
            ),
          ),
        ]
      : []),
    now().gone
      ? owner("repairs the project", () => set({ gone: undefined }))
      : {
          ...{
            name: "the project is not there any more",
            by: "surprise" as const,
          },
          run: () => set({ gone: now().now }),
        },
    ...(plan.steps.some((step) => step.state.kind === "waiting")
      ? [
          {
            ...{ name: "nothing happens for 15 days", by: "surprise" as const },
            run: () => pass(15 * 24 * 60),
          },
        ]
      : []),
    ...Object.entries(outages).map(([outage, name]): Event => ({
      ...{ name, by: "surprise" },
      async run() {
        set({ outage: outage as PlanWorld["outage"] });
        for (let i = 0; i < 2; i++) {
          await check();
          pass(3);
        }
        set({ outage: undefined });
      },
    })),
  ].sort((a, b) => (a.name < b.name ? -1 : 1));
}

export const rules = {
  ...{ now, load, pass, check, keyOf, eventsOf },
  // How often a design comes back has a limit in the engine of the designs.
  startsOf: ({ launches }: PlanWorld) =>
    launches.filter((l) => !l.existingAgentId).length,
  endOf: (world: PlanWorld) => {
    const { state, steps } = planOf(world);
    return state.kind === "running"
      ? undefined
      : [state.kind, ...steps.map((s) => s.state.kind)].join();
  },
};

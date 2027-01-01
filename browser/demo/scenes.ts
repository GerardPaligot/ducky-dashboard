// States of the demo that it only reaches after some time. `/?demo=checking` opens it there
// at once, so a proof of the screen never waits for the demo to play what Ducky does.
import { lastCheck } from "../../shared/final.ts";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { type Lesson } from "../../shared/schema/lessons.ts";
import { type WorkflowRequest } from "../../shared/schema/workflows.ts";
import { withWorkflow } from "../../shared/state/work.ts";
import { ago } from "./data/basics.ts";
import { records, versionOf } from "./data/designs.ts";
import { lessons } from "./data/lessons.ts";
import { gardener } from "./data/roadmaps.ts";
import { source } from "./data/workflows.ts";
import { openPull } from "./opened.ts";
import { readByLead, settle } from "./routes/designs.ts";
import { followLaunch } from "./runs.ts";
import { startAgent } from "./routes/launch.ts";
import { rulesPull } from "./routes/lessons.ts";
import { begin, wait } from "./routes/talks.ts";
import {
  answerCheck,
  mergeOrAsk,
  push,
  startCheck,
} from "./routes/workflows.ts";
import { mergeCheck } from "./routes/worktrees.ts";
import { change, read } from "./state.ts";

const act = (request: WorkflowRequest) =>
  change((old) => ({
    ...old,
    workflows: withWorkflow(old.workflows, request, old.follows),
  }));

function checkedAgain(pull: number, type: "reply" | "recheck", text: string) {
  const run = read().workflows!.runs.find((r) => r.pull?.number === pull)!;
  act({ type, id: run.id, check: lastCheck(run)!.requestId, text });
  // The author pushes what the owner answered.
  if (type === "reply") push(run.id);
  startCheck(run.id);
  return run.id;
}

const shared = "Let a neighbor water the plants";
const roomsToCheck =
  "Rooms without a plant can stay hidden.\nLook at the names of the rooms again.";
const [meals] = records;
const toChief = () =>
  act({ type: "approving", sourceId: source.id, by: "lead" });

function designRead() {
  toChief();
  meals.design.checks = [];
  meals.design.opinions = undefined;
  meals.opinion = undefined;
}

// The last lesson of the project, in another state.
const learned = (more: Partial<Lesson>) =>
  change((old) => ({
    ...old,
    lessons: { ...old.lessons!, list: [{ ...lessons[0], ...more }] },
  }));

const ownRule =
  "Give each date in a test the zone UTC. A check finds the others.";

// An agent wrote two accepted rules, and ended or was stopped.
function rulesApplied(stage: "Done" | "Stopped") {
  const [{ id, projectId, rules }] = lessons;
  const { instructions, settings } = gardener;
  const launch: ApprovedLaunch = {
    ...{ requestId: crypto.randomUUID(), projectId, lessons: id },
    ...settings,
    ...{ profile: "auto", bot: { id: gardener.id, instructions } },
    ...{ instructions: "", prompt: "", workflow: { review: [] } },
  };
  learned({
    // The owner wrote the first one again, and refused the second.
    rules: rules.map((r, i) => ({
      ...r,
      ...(i === 0 && { text: ownRule }),
      answer: i === 1 ? "refused" : "accepted",
    })),
    state: { kind: "applied", at: ago(0), launch: launch.requestId },
  });
  change((old) => {
    const next = followLaunch(startAgent(old, launch), launch);
    const [agent, ...others] = next.agents;
    return {
      ...next,
      agents: [{ ...agent, status: "done", stage }, ...others],
    };
  });
  openPull(launch, rulesPull);
}

export const scenes = {
  // Ducky has checked the worktrees as soon as a merge is done. The page offers to remove
  // them only after its own click, so that click stays.
  "merge-checked": () => void (mergeCheck.ready = true),
  // A conversation about a task, whose agent read it.
  "talk-waits"() {
    const { id } = read().workflows!.runs.find((r) => r.title === shared)!;
    wait(begin({ id: crypto.randomUUID(), work: id })!);
  },
  // No pull request has the accepted rules, because their agent was stopped.
  "rules-left": () => rulesApplied("Stopped"),
  // A pull request has them.
  "rules-written": () => rulesApplied("Done"),
  // An agent read the reviews, and nothing was worth a rule.
  "rules-none": () =>
    learned({
      rules: [],
      createdAt: ago(0),
      read: ago(0),
      state: { kind: "empty", at: ago(0) },
    }),
  // The author got an answer and pushed, and the check of the new commit works.
  checking: () => void checkedAgain(97, "reply", "Yes, remove them there too."),
  // The owner asked for another check, with their own text.
  "checking-again": () => void checkedAgain(99, "recheck", roomsToCheck),
  // That check answered, and the owner merges.
  "checked-again"() {
    const id = checkedAgain(99, "recheck", roomsToCheck);
    answerCheck(id);
    mergeOrAsk(id);
  },
  // The design has a new version, after the second opinion that it got.
  "design-changed"() {
    act({ type: "approving", sourceId: source.id, by: "you" });
    // Any launch of the demo says when it was sent.
    meals.design.opinions!.at(-1)!.message = meals.design.id;
    meals.file = meals.file!.replace(
      "# Steps for the builder",
      "## After the second opinion\nThe first point is right, and the design now follows it.\n\n$&",
    );
  },
  // The Chief of Staff reads a design that is ready.
  "design-read": designRead,
  // It approved that one, and the builder works.
  "design-approved"() {
    designRead();
    const version = versionOf(meals.file!);
    readByLead(meals, version);
    settle({ type: "approve", id: meals.design.id, version }, true);
  },
};

export function openScene(search: string) {
  const name = new URLSearchParams(search).get("demo");
  if (!name) return;
  if (!Object.hasOwn(scenes, name))
    throw Error(`The demo has no scene ${name}.`);
  scenes[name as keyof typeof scenes]();
}

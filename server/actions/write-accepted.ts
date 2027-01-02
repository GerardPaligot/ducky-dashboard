// Starts the work that the owner accepted: the rules, the principles and goals, or a cleanup. It
// is the start of a task, with the accepted work in the place of the task.
import { z } from "zod";
import { type GardenCleanup } from "../../shared/schema/garden.ts";
import { text } from "../../shared/schema/basics.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { compassTitle } from "../../shared/state/compass.ts";
import { gardenOf } from "../../shared/state/garden.ts";
import { define } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { type Planning } from "../launch-planning.ts";
import { startFacts } from "../start-facts.ts";
import { named } from "./common.ts";
import { quoted, wrong } from "./doing.ts";
import { draftStart, ofLaunch, startInput } from "./start.ts";

const name = text.min(1).max(300);

// What the form of this work has beside the work itself. All but the bot comes as JSON.
const how = startInput.pick({
  ...{ bot: true, tool: true, account: true, model: true, reasoning: true },
  ...{ computer: true, note: true, with: true, without: true },
});

const input = how.extend({ name });

type Input = z.infer<typeof input>;

type Waiting = { id: string; name: string };

const onlyPull =
  "It opens one pull request, and nothing changes in the project before you merge it.";

// What the page opens the form with, or why it cannot start now.
function readyOf({ gate, lesson }: Pick<Planning, "gate" | "lesson">) {
  const problem = gate?.();
  if (problem) throw wrong(problem);
  if (!lesson) throw wrong("This is not waiting for you any more.");
  return lesson.value;
}

const writing = (
  action: { name: string; about: string },
  {
    done,
    lesson,
    line,
    of,
    title,
    what,
  }: {
    // Those of the project that an agent can write.
    of: (overview: Snapshot, project: DuckyProject) => Waiting[];
    lesson: (
      ducky: Context,
      found: Waiting,
      launch: string,
    ) => Promise<Pick<Planning, "gate" | "lesson">>;
    what: string;
    title: (found: Waiting) => string;
    line: string;
    done: (found: Waiting) => string;
  },
) =>
  define<Input>({
    ...{ ...action, command: "do", values: ["name", "bot?"], needsCode: true },
    ...{ path: "/api/launch", input },
    async draft(ducky, project, { name, ...asked }, id) {
      const overview = await startFacts(ducky).overview();
      const all = of(overview, project);
      if (!all.length) throw wrong(`This project has no ${what} to write now.`);
      const found = named(all, name, what);
      const planning = await lesson(ducky, found, id("launch"));
      return draftStart(ducky, project, asked, id, {
        ...{ lesson: readyOf(planning), title: title(found), line },
        ...{ target: "accepted " + found.id, done: done(found) },
      });
    },
    ...ofLaunch,
  });

const rules = "rules";
const principles = "principles";

const isToDo = ({ state }: GardenCleanup) => state.kind === "proposed";

export const acceptedActions = [
  writing(
    {
      name: "write-rules",
      about:
        "Starts an agent that writes what you accepted: rules, or principles.",
    },
    {
      of: ({ compass, lessons }, { id }) => [
        ...(lessons?.list ?? [])
          .filter((l) => l.projectId === id && l.state.kind === "proposed")
          .map((l) => ({ id: l.id, name: rules })),
        ...(compass ?? []).flatMap((c) =>
          c.projectId === id && c.id && c.state === "proposed"
            ? [{ id: c.id, name: principles }]
            : [],
        ),
      ],
      lesson: async ({ compassEngine, lessonEngine }, found, launch) =>
        found.name === rules
          ? lessonEngine.applying(found.id, launch)
          : compassEngine.applying(found.id, launch),
      what: "accepted rules",
      title: (found) =>
        found.name === rules
          ? "write the rules that you accepted"
          : `write what you accepted of “${compassTitle}”`,
      line: "The agent writes only what you accepted. " + onlyPull,
      done: (found) =>
        found.name === rules
          ? "An agent writes the rules."
          : "An agent writes the files.",
    },
  ),
  writing(
    {
      name: "write-cleanup",
      about: "Accepts a cleanup of the Gardener, and starts an agent on it.",
    },
    {
      of: (overview, project) =>
        gardenOf(project.id, overview)
          .cleanups.filter(isToDo)
          .map(({ id, title }) => ({ id, name: title })),
      lesson: async ({ gardenEngine }, found, launch) =>
        gardenEngine.applying(found.id, launch),
      what: "cleanup",
      title: (found) => `do the cleanup ${quoted(found.name)}`,
      line:
        "The agent does only the cleanup that you accepted, with its rule if it has one. " +
        onlyPull,
      done: () => "An agent does the cleanup.",
    },
  ),
];

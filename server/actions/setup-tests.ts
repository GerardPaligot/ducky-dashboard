// The tests of a reviewer on the bugs that its project knows.
import { z } from "zod";
import {
  agentsOf,
  costOfTest,
  noMatcher,
  sameVersion,
  testUseOf,
  versionOf,
} from "../../shared/bug-tests.ts";
import { botsOf } from "../../shared/bots.ts";
import { text } from "../../shared/schema/basics.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import {
  fewestBugs,
  mostCases,
  shownBugTests,
  version,
  type BugTest,
  type BugTestRequest,
} from "../../shared/schema/bug-tests.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { learnerOf } from "../../shared/lessons.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { type Context } from "../context.ts";
import { lookAt, lookFor } from "../setup/again.ts";
import { named } from "./common.ts";
import {
  bodyOf,
  checkStart,
  count,
  doing,
  onOff,
  oneOf,
  wrong,
} from "./doing.ts";

const ofTests = doing<BugTestRequest>("/api/bug-tests");

const testId = z.object({ test: z.uuid() });

// What the page shows about one reviewer and its tests.
export const testsOf = async (
  ducky: Context,
  { id }: Pick<DuckyProject, "id">,
  bot: Pick<Bot, "id">,
) => bodyOf(await ducky.bugTestEngine.show(id, bot.id), shownBugTests);

const testsIn = ({ bugTests }: Context, { id }: DuckyProject) =>
  bugTests.of(id);

const nameIn = ({ bots }: Context, { botId }: BugTest) =>
  bots.list().find((b) => b.id === botId)?.name ?? "a deleted bot";

const oneTest = (ducky: Context, all: BugTest[], wanted?: string) =>
  oneOf(all, wanted, {
    nameOf: (test) => `${nameIn(ducky, test)}, ${test.createdAt}`,
    what: "test",
  });

export const testActions = [
  ofTests({
    name: "bug-test-start",
    about:
      'Tests a reviewer on the known bugs of this project. --stdin takes a change to compare with it, such as {"change":{"instructions":"<text>","settings":{"model":"<model>"}}}.',
    input: {
      bot: text,
      pulls: count.default(mostCases),
      change: z
        .strictObject({
          instructions: version.shape.instructions.optional(),
          settings: z.record(z.string(), text).optional(),
        })
        .optional(),
    },
    values: ["bot", "pulls?"],
    async make({ ducky, id, input, overview, project }) {
      const all = botsOf(ducky.bots.list(), project.sourceId);
      const bot = named(all, input.bot, "bot");
      if (!testUseOf(bot))
        throw wrong(
          "Only a bot that reviews code without starting the product can be tested on known bugs.",
        );
      checkStart({ overview, project });
      const { bugs, missing, price, tests } = await testsOf(
        ducky,
        project,
        bot,
      );
      if (tests.some((t) => t.state.kind === "running"))
        throw wrong(
          "A test already runs in this project. Wait for its end, or stop it.",
        );
      if (missing)
        throw wrong(
          `A test needs ${fewestBugs} known bugs. ${missing === 1 ? "1 is" : `${missing} are`} missing.`,
        );
      if (!learnerOf(all, project.sourceId)) throw wrong(noMatcher);
      const own = versionOf(bot);
      const { change } = input;
      const parsed =
        change &&
        version.safeParse({
          instructions: change.instructions ?? own.instructions,
          settings: { ...own.settings, ...change.settings },
        });
      if (parsed && !parsed.success)
        throw wrong("Check the instructions and the settings of the change.");
      const next = parsed?.data;
      if (next && sameVersion(own, next))
        throw wrong("Change the instructions or the model first.");
      const most = new Set(
        bugs.filter((b) => b.usable && !b.takenOut).map((b) => b.pull),
      ).size;
      const pulls = Math.min(input.pulls, mostCases, most);
      const agents = agentsOf(pulls, next ? 2 : 1);
      const test = id("test");
      return {
        request: {
          ...{ type: "start", projectId: project.id, botId: bot.id },
          ...{ requestId: test, pulls, change: next },
        },
        title: `Tests ${bot.name} on the known bugs of ${counted(pulls, "pull request")}.`,
        lines: [
          next ? "Compares it with a change." : "Tests it as it is now.",
          `${counted(agents.reviews, "review")} and up to ${counted(agents.comparisons, "comparison")} start.`,
        ],
        warnings: [costOfTest(price, agents)],
        prompts: change?.instructions
          ? [{ name: "Instructions to test", text: change.instructions }]
          : undefined,
        seen: lookFor({ test }),
        target: "bug tests " + project.sourceId,
        done: "The test started. ducky learned shows what it finds.",
      };
    },
    happened: lookAt(testId, ({ bugTests }, { test }) =>
      bugTests.get(test) ? "done" : "nothing",
    ),
    result: ({ ids }): Record<string, string> =>
      ids.test ? { test: ids.test } : {},
  }),
  ofTests({
    name: "bug-test-stop",
    about: "Stops the test that runs, and its agents.",
    input: {},
    make({ ducky, project }) {
      const running = testsIn(ducky, project).filter(
        (t) => t.state.kind === "running",
      );
      const test = oneTest(ducky, running);
      return {
        request: { type: "stop", id: test.id },
        title: `Stops the test of ${nameIn(ducky, test)}.`,
        lines: ["Its agents stop, and it gives no result."],
        seen: lookFor({ test: test.id }),
        ...{ target: "bug test " + test.id, done: "The test is stopped." },
      };
    },
    happened: lookAt(testId, ({ bugTests }, { test }) =>
      bugTests.get(test)?.state.kind === "running" ? "nothing" : "done",
    ),
  }),
  ofTests({
    name: "bug-test-drop",
    about: "Says that you do not want the change of a test.",
    input: { test: text.optional() },
    values: ["test?"],
    make({ ducky, input, project }) {
      const open = testsIn(ducky, project).filter(
        (t) =>
          t.state.kind !== "running" && t.versions.length > 1 && !t.dropped,
      );
      const test = oneTest(ducky, open, input.test);
      return {
        request: { type: "drop", id: test.id },
        title: `Drops the change that this test of ${nameIn(ducky, test)} compared.`,
        lines: ["The bot stays as it is, and the result stays too."],
        seen: lookFor({ test: test.id }),
        ...{ target: "bug test " + test.id, done: "You dropped the change." },
      };
    },
    happened: lookAt(testId, ({ bugTests }, { test }) =>
      bugTests.get(test)?.dropped ? "done" : "nothing",
    ),
  }),
  ofTests({
    name: "bug-test-mark",
    about:
      "Says that another finding of a test is a real bug, or not any more.",
    needsCode: false,
    input: { finding: text, on: onOff.default(true) },
    values: ["finding", "on?"],
    make({ ducky, input, project }) {
      const found = testsIn(ducky, project).flatMap(({ cases, id }) =>
        cases.flatMap(({ pull, reviews }) =>
          reviews
            .flatMap((r) => r.found ?? [])
            .filter((f) => f.label === input.finding)
            .map(({ label }) => ({ id, pull, label })),
        ),
      )[0];
      if (!found)
        throw wrong(
          "No test here has this finding. ducky learned lists them with their names.",
        );
      return {
        request: { type: "mark", ...found, real: input.on },
        title: "Marks a finding of a test.",
        target: "bug test " + found.id,
        done: input.on
          ? "It counts as a real bug."
          : "It does not count as a real bug any more.",
      };
    },
  }),
  ofTests({
    name: "bug-test-bug",
    about:
      "Takes a known bug out of the next tests with off, or puts it back with on.",
    needsCode: false,
    input: { finding: text, on: onOff },
    async make({ ducky, input, project }) {
      const tested = botsOf(ducky.bots.list(), project.sourceId).find((b) =>
        testUseOf(b),
      );
      if (!tested) throw wrong("This project has no reviewer to test.");
      const { bugs } = await testsOf(ducky, project, tested);
      const bug = bugs.find((b) => b.findings.includes(input.finding));
      if (!bug)
        throw wrong(
          bugs.length
            ? `Give the ID of a finding of one known bug: ${bugs.map((b) => `${b.findings[0]} (#${b.pull})`).join(", ")}.`
            : "No bug is known yet.",
        );
      const { findings, pull } = bug;
      const { on } = input;
      return {
        request: {
          ...{ type: "bug", projectId: project.id, pull, findings },
          out: !on,
        },
        title: `${on ? "Puts back" : "Takes out"} the bug of #${pull}.`,
        target: "known bugs " + project.sourceId,
        done: `${on ? "Put back" : "Took out"} the bug of #${pull}.`,
      };
    },
  }),
];

// The test of the principles: one agent makes situations of the decisions that were kept
// aside, another one answers them from the principles only, and Ducky compares.
import { createHash, randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import { hasCode, meetsOwnLists } from "../shared/tasks.ts";
import {
  compassLimits,
  casesAnswer,
  testAnswer,
  type CasesAnswer,
  type Compass,
  type CompassRequest,
  type CompassTest,
  type ShownTest,
  type TestAnswer,
  type TestCase,
} from "../shared/schema/compass.ts";
import {
  linesAfter,
  type CompassFile,
  readCompass,
  renderCompass,
  resultsOf,
  testerMethod,
  writerMethod,
} from "../shared/compass.ts";
import {
  leakIn,
  learnerOf,
  sameWords,
  type HiddenTitle,
} from "../shared/lessons.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type ChoiceEngine } from "./choices.ts";
import {
  versionOf,
  type ProjectFile,
  type ProjectFiles,
} from "./compass-files.ts";
import { hashOf, withoutAddresses } from "./leads.ts";
import { findLinked } from "./linked.ts";
import { type Catalog } from "./orchestrators/index.ts";
import {
  now,
  requestFor,
  startAlone,
  whyOver,
  type Proposing,
} from "./proposals.ts";
import { Refusal } from "./refusal.ts";
import { ok, over, refuse, type Answer } from "./route.ts";
import { type Stores } from "./storage/index.ts";

const least = compassLimits.tested;

const few = `Not tested. A test needs ${least} decisions that were kept aside. Ducky keeps some when it looks for proposals, once this project has about 15.`;

const howToWrite = {
  send: 'JSON: {"cases":[…]}, with each decision once.',
  case: { id: "<id>", situation: "…", options: ["…", "…"], chosen: 0 },
  unusable: { id: "<id>", unusable: "why nobody can use it" },
  rules: [
    `2 to 4 options of ${compassLimits.field} characters at most, each on one line. \`chosen\` is the place of what the owner chose, from 0.`,
  ],
};

const howToAnswer = {
  send: 'JSON: {"answers":[…]}, with each situation once.',
  answer: { id: "<id>", option: 0, principle: "its name, or null" },
  rules: ["`option` is the place of your option, from 0."],
};

const shuffled = (length: number) => {
  const order = Array.from({ length }, (_, i) => i);
  for (let i = length - 1; i > 0; i--) {
    const other = randomInt(i + 1);
    [order[i], order[other]] = [order[other], order[i]];
  }
  return order;
};

// The decisions of a test by an ID that says nothing, unlike their own. It is the same each
// time that its agent asks.
const numbered = <T extends { id: string }>(test: string, decisions: T[]) =>
  new Map(
    decisions.map((d): [string, T] => {
      const hex = createHash("sha256")
        .update(test + d.id)
        .digest("hex");
      const parts = [
        ...[hex.slice(0, 8), hex.slice(8, 12), "4" + hex.slice(13, 16)],
        ...["8" + hex.slice(17, 20), hex.slice(20, 32)],
      ];
      return [parts.join("-"), d];
    }),
  );

type Problem = { at: string; problem: string };

// How the answer of an agent is read, with what it is told when Ducky cannot read it.
export const expected =
  <T>(schema: z.ZodType<T>, how: object, take: (value: T) => Promise<Answer>) =>
  async (value: unknown): Promise<Answer> => {
    const { data, error } = schema.safeParse(value);
    if (!error) return take(data);
    return {
      status: 400,
      body: {
        error: "Ducky cannot read this answer. Correct it and send it again.",
        problems: error.issues.map(({ message, path }) => ({
          at: path.join("."),
          problem: message,
        })),
        how,
      },
    };
  };

const wrong = (what: string, problems: Problem[], how: object): Answer => ({
  status: 400,
  body: {
    error: `Ducky did not take ${what}. Correct them and send all of them again.`,
    ...{ problems, how },
  },
});

// Each of them has to come once, and nothing else.
function missingIn(ids: string[], sent: { id: string }[], at: string) {
  const problems = sent.flatMap(({ id }, i): Problem[] =>
    !ids.includes(id)
      ? [{ at: `${at}.${i}.id`, problem: "Ducky did not give this ID." }]
      : sent.findIndex((s) => s.id === id) < i
        ? [{ at: `${at}.${i}.id`, problem: "An earlier one has this ID." }]
        : [],
  );
  for (const id of ids)
    if (!sent.some((s) => s.id === id))
      problems.push({ at, problem: `${id} is missing.` });
  return problems;
}

// Whether its lines are about the file as it is now, so they are not merged yet.
export const isTestable = ({ base, state }: Compass, version: string | null) =>
  ["proposed", "applied"].includes(state.kind) && base?.principles === version;

// The principles of a proposal, as its file would have them now.
const proposed = (value: Compass, text?: string) =>
  renderCompass(text, linesAfter(value.principles), "principles");

export function createCompassTest(
  deps: Proposing & { stores: Stores },
  choices: ChoiceEngine,
  {
    filesOf,
    titlesOf,
  }: {
    filesOf: (project: DuckyProject) => Promise<ProjectFiles | undefined>;
    titlesOf: (project: DuckyProject) => Promise<HiddenTitle[]>;
  },
) {
  const { directory, stores, turnOf } = deps;
  const { bots, checks, compass, projects } = stores;
  const { tests } = compass;
  // Those whose agent starts now.
  const starting = new Set<string>();

  const isLive = ({ state }: CompassTest) =>
    state.kind === "writing" || state.kind === "testing";

  const live = () => tests.list().filter(isLive);

  // The request ID of the agent that works for it now.
  const launchOf = ({ id, state }: CompassTest) =>
    state.kind === "testing" ? state.launch : id;

  const working = (launch: string) =>
    live().find((test) => launchOf(test) === launch);

  const stop = (test: CompassTest, reason: string, isFew?: true) =>
    tests.change(test.id, [test.state.kind], {
      state: { kind: "stopped", at: now(), reason, few: isFew },
    });

  async function start(
    test: CompassTest,
    use: ProfileId,
    project: DuckyProject,
    catalog: Catalog,
  ): Promise<Answer> {
    const bot = learnerOf(bots.list(), project.sourceId);
    if (!bot) return refuse(409, "This project has no Assistant.");
    const launch = launchOf(test);
    const method = use === "compass-writer" ? writerMethod : testerMethod;
    starting.add(test.id);
    try {
      return await startAlone(
        deps,
        requestFor(use, launch, project.id, bot),
        ...([project, catalog] as const),
        {
          askedAt: now(),
          gate: () => (working(launch) ? undefined : "It was cancelled."),
        },
        (prompt, address, key) =>
          prompt + "\n" + method(address, key, meetsOwnLists(project)),
      );
    } finally {
      starting.delete(test.id);
    }
  }

  // The cases of a test, with new IDs and the options in another order.
  function casesFor(projectId: string): TestCase[] {
    const known = compass.casesOf(projectId);
    return choices.casesFor(projectId).flatMap(({ id: choiceId }) => {
      const found = known.get(choiceId);
      return found
        ? [
            {
              ...{ id: randomUUID(), choiceId },
              order: shuffled(found.options.length),
            },
          ]
        : [];
    });
  }

  const unwritten = (projectId: string) => {
    const known = compass.casesOf(projectId);
    return choices.casesFor(projectId).filter(({ id }) => !known.has(id));
  };

  // What the test does once each decision has its situation.
  function withCases(projectId: string): Pick<CompassTest, "cases" | "state"> {
    const cases = casesFor(projectId);
    return cases.length < least
      ? {
          cases: [],
          state: { kind: "stopped", at: now(), reason: few, few: true },
        }
      : { cases, state: { kind: "testing", launch: randomUUID() } };
  }

  async function begin({
    projectId,
    proposal,
  }: Extract<CompassRequest, { type: "test" }>): Promise<Answer> {
    const catalog = await directory();
    const project = findLinked(projects, catalog, projectId);
    if ("status" in project) return project;
    if (!hasCode(project))
      return refuse(409, "This needs a project with a code service.");
    const [last] = tests.of(projectId);
    if (last && isLive(last)) {
      const turn = await turnOf(projects.assignment(launchOf(last)), catalog);
      // Without its tool, nobody can stop its agent, and the next test ends its key.
      if (starting.has(last.id) || (turn.kind === "working" && !turn.unread))
        return refuse(409, "A test runs already.");
    }
    if (!learnerOf(bots.list(), project.sourceId))
      return refuse(
        409,
        "This project has no Assistant. Add one in the Team tab, because it does this work.",
      );
    const files = await filesOf(project);
    if (!files?.commit)
      return refuse(409, "Ducky could not read the default branch. Try again.");
    const { text, version } = files.principles;
    let tested = text;
    if (proposal) {
      const value = compass.proposals.get(proposal);
      if (
        value?.projectId !== projectId ||
        !["proposed", "applied"].includes(value.state.kind)
      )
        return refuse(409, "These proposals are not there any more.");
      const isMerged = !!text && version === versionOf(proposed(value, text));
      if (value.base?.principles !== version && !isMerged)
        return refuse(
          409,
          "The principles changed on the default branch since these proposals.",
        );
      tested = proposed(value, text);
    }
    if (
      tested === undefined ||
      readCompass(tested, "principles").state !== "ready"
    )
      return refuse(
        409,
        "There are no principles that Ducky can read. Accept some, or correct the file.",
      );
    const base = {
      ...{ id: randomUUID(), projectId, createdAt: now() },
      ...{ version: versionOf(tested), text: tested },
      from: proposal ?? "file",
    };
    const kept = choices.casesFor(projectId).length;
    const isWriting = kept >= least && !!unwritten(projectId).length;
    const test: CompassTest = {
      ...base,
      ...(isWriting
        ? { cases: [], state: { kind: "writing" } }
        : withCases(projectId)),
    };
    tests.add(test);
    if (!isLive(test)) return ok();
    // One that started nothing goes, so the result before it stays on the page.
    const use = isWriting ? "compass-writer" : "compass-tester";
    try {
      const answer = await start(test, use, project, catalog);
      if (answer.status === 200) return ok();
      tests.remove(test.id);
      return answer;
    } catch (error) {
      if (!projects.assignment(launchOf(test))) tests.remove(test.id);
      throw error;
    }
  }

  // Starts the second agent, after the answer of the first one went out.
  async function goOn(test: CompassTest) {
    try {
      const catalog = await directory();
      const project = findLinked(projects, catalog, test.projectId);
      const answer =
        "status" in project
          ? project
          : await start(test, "compass-tester", project, catalog);
      if (answer.status !== 200)
        stop(
          test,
          (answer.body as { error?: string }).error ??
            "The second agent did not start.",
        );
    } catch (error) {
      if (!projects.assignment(launchOf(test)))
        stop(
          test,
          error instanceof Refusal
            ? error.message
            : "The second agent did not start.",
        );
    } finally {
      starting.delete(test.id);
    }
  }

  async function receiveCases(
    { id, projectId }: CompassTest,
    { cases }: CasesAnswer,
  ): Promise<Answer> {
    const project = projects.list().find((p) => p.id === projectId);
    if (!project) return over();
    const titles = await titlesOf(project).catch(() => {
      throw new Refusal(
        502,
        "Ducky could not check these situations. Send them again in a minute.",
      );
    });
    if (tests.get(id)?.state.kind !== "writing" || !working(id)) return over();
    const byNumber = numbered(id, unwritten(projectId));
    const problems = missingIn([...byNumber.keys()], cases, "cases");
    cases.forEach((sent, i) => {
      const add = (field: string, problem: string) =>
        problems.push({ at: `cases.${i}.${field}`, problem });
      if ("unusable" in sent) return;
      const { chosen, options, situation } = sent;
      if (chosen >= options.length) add("chosen", "No option has this place.");
      if (
        options.some((o, n) => options.slice(0, n).some((p) => sameWords(o, p)))
      )
        add("options", "Two options are the same.");
      for (const text of [situation, ...options]) {
        const leak = leakIn(text, titles);
        if (leak) add("situation", `It has ${leak}. Leave that out.`);
      }
    });
    if (problems.length) return wrong("these situations", problems, howToWrite);
    for (const sent of cases) {
      const { id: choiceId } = byNumber.get(sent.id)!;
      // No later test asks it again.
      if ("unusable" in sent) choices.release(choiceId);
      else
        compass.addCase(choiceId, projectId, {
          ...{ situation: sent.situation, options: sent.options },
          owner: sent.chosen,
        });
    }
    const next = withCases(projectId);
    if (!tests.change(id, ["writing"], next)) return over();
    if (next.state.kind === "testing") {
      starting.add(id);
      void goOn(tests.get(id)!);
    }
    return ok({ taken: true });
  }

  function receiveAnswers(test: CompassTest, { answers }: TestAnswer): Answer {
    const file = readCompass(test.text, "principles");
    const names = file.state === "ready" ? file.lines.map((l) => l.name) : [];
    const known = compass.casesOf(test.projectId);
    const problems = missingIn(
      test.cases.map((c) => c.id),
      answers,
      "answers",
    );
    const cases = test.cases.map((c): TestCase => {
      const i = answers.findIndex((a) => a.id === c.id);
      if (i < 0) return c;
      const { option, principle } = answers[i];
      const name = names.find((n) => principle && sameWords(n, principle));
      const add = (field: string, problem: string) =>
        problems.push({ at: `answers.${i}.${field}`, problem });
      if (option >= c.order.length) add("option", "No option has this place.");
      if (principle !== null && !name)
        add("principle", "No principle has this name. Send null for none.");
      const answer = c.order[option];
      return {
        ...{ ...c, answer, principle: name },
        result: !name
          ? "none"
          : answer === known.get(c.choiceId)?.owner
            ? "like"
            : "different",
      };
    });
    if (problems.length) return wrong("these answers", problems, howToAnswer);
    return tests.change(test.id, ["testing"], {
      cases,
      state: { kind: "done", at: now(), launch: launchOf(test) },
    })
      ? ok({ taken: true })
      : over();
  }

  function describe(launch: string): Answer {
    const test = working(launch);
    if (!test) return over();
    if (test.state.kind === "writing")
      return ok(
        withoutAddresses({
          decisions: [...numbered(test.id, unwritten(test.projectId))].map(
            ([id, { asked, said }]) => ({ id, asked, said }),
          ),
          how: howToWrite,
        }),
      );
    const known = compass.casesOf(test.projectId);
    // Nothing else: the ID of a decision, its date or its work would lead to the answer.
    return ok({
      principles: test.text,
      cases: test.cases.map(({ choiceId, id, order }) => {
        const { options, situation } = known.get(choiceId)!;
        return { id, situation, options: order.map((i) => options[i]) };
      }),
      how: howToAnswer,
    });
  }

  function judge({
    case: caseId,
    test: id,
    wrong,
  }: Extract<CompassRequest, { type: "judge" }>): Answer {
    const test = tests.get(id);
    const found = test?.cases.find((c) => c.id === caseId);
    if (test?.state.kind !== "done" || found?.result !== "different")
      return refuse(404, "This test is not there any more. Refresh the page.");
    if (found.judged)
      return refuse(409, "You said already what was wrong here.");
    choices.judge(found.choiceId, wrong);
    tests.change(id, ["done"], {
      cases: test.cases.map((c) =>
        c.id === caseId ? { ...c, judged: wrong } : c,
      ),
    });
    return ok();
  }

  // The principle that the owner called wrong for each decision, with what it led to. Not
  // once the file has other words for it.
  function corrections(projectId: string, now: CompassFile) {
    const known = compass.casesOf(projectId);
    const rawIn = (file: CompassFile, name: string) =>
      file.state === "ready"
        ? file.lines.find((l) => sameWords(l.name, name))?.raw.trim()
        : undefined;
    return new Map(
      tests.of(projectId).flatMap(({ cases, text }) => {
        const then = readCompass(text, "principles");
        return cases.flatMap(({ answer, choiceId, judged, principle = "" }) => {
          const raw = rawIn(now, principle);
          return judged === "principle" && raw && raw === rawIn(then, principle)
            ? [
                [
                  choiceId,
                  { principle, ledTo: known.get(choiceId)?.options[answer!] },
                ] as const,
              ]
            : [];
        });
      }),
    );
  }

  function shown(
    projectId: string,
    { text, version }: Pick<ProjectFile, "text" | "version">,
    proposal?: Compass,
  ): ShownTest | undefined {
    const [test] = tests.of(projectId);
    if (!test) return;
    const known = compass.casesOf(projectId);
    const { cases, createdAt, from, id, state } = test;
    // A test of accepted lines counts until these lines change. Once they are merged, the
    // file is another one than theirs, and only its version counts.
    const isOfProposal =
      proposal?.id === from &&
      isTestable(proposal, version) &&
      versionOf(proposed(proposal, text)) === test.version;
    return {
      ...{ id, createdAt, state, from },
      old: test.version !== version && !isOfProposal,
      ...resultsOf(test),
      cases: cases.flatMap(
        ({ answer, choiceId, id, judged, principle, result }) => {
          const found = known.get(choiceId);
          return result === "different" && found && answer !== undefined
            ? [
                {
                  ...{ id, situation: found.situation, judged, principle },
                  owner: found.options[found.owner],
                  bot: found.options[answer],
                },
              ]
            : [];
        },
      ),
    };
  }

  return {
    ...{ begin, corrections, describe, judge, live, shown },
    find(key: string): string | undefined {
      const id = checks.ownerOf(hashOf(key));
      return id && working(id) ? id : undefined;
    },
    // Takes the answer that the agent of a key can send now.
    expects(launch: string) {
      const test = working(launch);
      if (!test) return;
      return test.state.kind === "writing"
        ? expected(casesAnswer, howToWrite, (v) => receiveCases(test, v))
        : expected(testAnswer, howToAnswer, async (v) =>
            receiveAnswers(test, v),
          );
    },
    // Follows the agent that works for it.
    async follow(test: CompassTest, catalog: Catalog) {
      if (starting.has(test.id)) return;
      const reason = whyOver(
        await turnOf(projects.assignment(launchOf(test)), catalog),
      );
      const known = tests.get(test.id);
      // Its second agent can have started meanwhile.
      if (
        reason &&
        known &&
        launchOf(known) === launchOf(test) &&
        isLive(known)
      )
        stop(known, reason);
    },
  };
}

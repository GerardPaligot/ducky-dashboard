// The principles and the goals of a project: an agent proposes them from what the owner
// decided, Ducky checks each one, and the owner decides. `compass-test.ts` tests them.
import { randomUUID } from "node:crypto";
import { codeName, codeOf, privateNames } from "../services/index.ts";
import {
  asLesson,
  changesFile,
  compassKinds,
  compassProblem,
  fillFiles,
  finderMethod,
  linesAfter,
  startOf,
  renderCompass,
  targetProblem,
  toDecide,
} from "../shared/compass.ts";
import { leakIn, learnerOf } from "../shared/lessons.ts";
import { commenter } from "../shared/schema/comments.ts";
import {
  compassAnswer,
  goalFields,
  principleFields,
  type Compass,
  type CompassAnswer,
  type CompassHead,
  type CompassKind,
  type CompassLine,
  type CompassRequest,
  type CompassSource,
  type CompassView,
  type RefusedLine,
} from "../shared/schema/compass.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { hasCode, meetsOwnLists } from "../shared/tasks.ts";
import { type ChoiceEngine } from "./choices.ts";
import { countsOf } from "./compass-counts.ts";
import { checkAnswer, howToPropose, principlesFrom } from "./compass-check.ts";
import {
  filesOf,
  type ProjectFile,
  type ProjectFiles,
} from "./compass-files.ts";
import { createCompassTest, expected, isTestable } from "./compass-test.ts";
import { withoutAddresses } from "./leads.ts";
import { createProposals, now, type Proposing } from "./proposals.ts";
import { Refusal } from "./refusal.ts";
import { ok, over, refuse, type Answer } from "./route.ts";
import { inBatches } from "./sources/cache.ts";
import { type Ended } from "./sources/roles.ts";
import { explain } from "./sources/problems.ts";
import { type Stores } from "./storage/index.ts";
import { readTitles } from "./titles.ts";
import { rootOfWork } from "./located.ts";

const gone = "These proposals are not there any more. Refresh the page.";

export const noAssistant =
  "This project has no Assistant. Add one in the Team tab, because it does this work.";

const refusalsOf = (value: Compass): RefusedLine[] =>
  compassKinds.flatMap((kind) =>
    value[kind].flatMap(({ answer, change, fields, id, name }) =>
      answer === "refused" && change !== "kept"
        ? [
            {
              ...{ id, projectId: value.projectId, kind },
              ...{ change, name, fields },
            },
          ]
        : [],
    ),
  );

const unreadable = (path: string) =>
  `Ducky cannot read ${path} as a list of lines that each start with "## ", or it is too long. Correct it, or choose another path.`;

export function createCompass(
  deps: Proposing & { stores: Stores },
  choices: ChoiceEngine,
  recent: () => Promise<Snapshot>,
) {
  const { directory, reading, services, stores } = deps;
  const { compass, projects } = stores;
  const store = compass.proposals;

  const engine = createProposals<Compass, RefusedLine>(deps, {
    name: "compass",
    use: "compass-finder",
    store,
    botOf: learnerOf,
    fill: (prompt, address, key, { projectId }) => {
      const ownLists = meetsOwnLists(projectOf(projectId));
      return prompt + "\n" + finderMethod(address, key, ownLists);
    },
    decided: (value) => ({ refused: refusalsOf(value), forget: [] }),
    undone: (value) => refusalsOf(value).map((r) => r.id),
    commitOf: ({ base }) => base?.commit,
    parts: ({ goals, principles }) => [...principles, ...goals],
    problem: compassProblem,
    written: (value) => ({
      value: asLesson(value, compass.pathsOf(value.projectId)),
    }),
    texts: {
      gone,
      works: "An agent still writes the last lines. Wait for its pull request.",
      left: "No pull request has the last accepted lines. Show them again or close them first.",
      unchecked:
        "Ducky could not check if a pull request has the accepted lines.",
      writing: "An agent still writes these lines.",
      changed:
        "The proposals changed. Refresh the page and check the prompt again.",
      has: (pull) => `#${pull} has these lines already.`,
    },
  });
  const { turn, working } = engine;

  const titlesOf = (project: DuckyProject) =>
    readTitles(services, stores, recent, project);

  const projectOf = (id?: string) => projects.list().find((p) => p.id === id);

  const readFiles = (project: DuckyProject) =>
    filesOf({ services, stores }, project);

  const testing = createCompassTest(deps, choices, {
    ...{ filesOf: readFiles, titlesOf },
  });

  async function propose(projectId: string): Promise<Answer> {
    const catalog = await directory();
    const found = engine.prepare(catalog, projectId);
    if ("status" in found) return found;
    const { bot, project } = found;
    if (!hasCode(project))
      return refuse(409, "This needs a project with a code service.");
    const [last] = store.of(projectId);
    if (last && (last.state.kind === "working" || engine.isStarting(last.id)))
      return refuse(409, "An agent already looks for proposals.");
    const isOpen = last?.state.kind === "proposed";
    // What is only questions can go on, once one of them has an answer.
    if (
      isOpen &&
      (toDecide(last).length ||
        compassKinds.some((kind) => changesFile(last[kind])) ||
        !last.questions.some((q) => q.answer))
    )
      return refuse(409, "Decide about the proposals first, or close them.");
    const hides = last && (await engine.unwritten(last, project, catalog));
    if (hides) return refuse(409, hides);
    if (!bot) return refuse(409, noAssistant);
    await reading.latest(project);
    const files = await readFiles(project);
    if (!files?.commit)
      return refuse(409, "Ducky could not read the default branch. Try again.");
    for (const kind of compassKinds)
      if (["long", "unreadable"].includes(files[kind].found.state))
        return refuse(409, unreadable(files[kind].path));
    const ended = await services
      .readEnded(project.repository)
      .catch((error: unknown) => {
        throw new Refusal(
          502,
          "Ducky could not read the pull requests that ended. " +
            explain(codeName(project.repository), error),
        );
      });
    choices.collect(projectId, ended);
    choices.setAside(projectId);
    const value: Compass = {
      ...{ id: randomUUID(), projectId, createdAt: now() },
      ...{ principles: [], goals: [], questions: [] },
      state: { kind: "waiting" },
    };
    const begin = () =>
      engine.begin(value, project, catalog, bot, {
        base: {
          commit: files.commit!,
          principles: files.principles.version,
          goals: files.goals.version,
          starts: {
            principles: startOf(files.principles.text, "principles").length,
            goals: startOf(files.goals.text, "goals").length,
          },
        },
      });
    if (!isOpen) return begin();
    // As Close does. The new agent can ask what was refused before its start is over.
    store.change(
      last.id,
      ["proposed"],
      { state: { kind: "closed", at: now() } },
      { refused: refusalsOf(last) },
    );
    try {
      return await begin();
    } finally {
      // Nothing started, so the owner gets the questions back.
      if (!store.get(value.id))
        store.change(
          last.id,
          ["closed"],
          { state: last.state },
          { forget: refusalsOf(last).map((r) => r.id) },
        );
    }
  }

  // The pull requests whose comments the agent can read, and those that nobody merged.
  function readableIn(project: DuckyProject, id: string, ended: Ended[]) {
    const { pulls } = choices.aside(project.id);
    const first = projects
      .assignments(project.id)
      .filter((a) => a.requestId !== id)
      .at(-1);
    const before = first ? Date.parse(first.createdAt) : Infinity;
    return ended.filter(
      ({ at, number, state }) =>
        !pulls.has(number) && (state === "closed" || Date.parse(at) < before),
    );
  }

  // What the agent reads before it proposes something.
  async function describe(id: string): Promise<Answer> {
    const found = working(id);
    if (!found) return over();
    const { project } = found;
    const { repository } = project;
    const [files, ended, { account }] = await Promise.all([
      readFiles(project),
      services.readEnded(repository),
      services.readCommenter(repository),
    ]).catch((error: unknown) => {
      throw new Refusal(
        502,
        "Ducky could not read the pull requests. Ask again in a minute. " +
          explain(codeName(repository), error),
      );
    });
    // It becomes a part of a command.
    if (!commenter.shape.account.safeParse(account).success)
      throw Error("Unknown account");
    const decisions = choices.forPrompt(project.id);
    const wrong = testing.corrections(project.id, files!.principles.found);
    const answered = decisions.filter((d) => d.kind === "question").length;
    const fileOf = (kind: CompassKind) => {
      const { found, path, text } = files![kind];
      return { path, state: found.state, text };
    };
    return ok(
      withoutAddresses({
        readAt: now(),
        repository,
        files: { principles: fileOf("principles"), goals: fileOf("goals") },
        decisions: decisions.map((decision) => ({
          ...decision,
          correction: wrong.get(decision.id),
        })),
        principlesFrom: principlesFrom(decisions.length - answered, answered),
        refused: store.refusedOf(project.id).map(({ id: _, ...line }) => ({
          ...{ kind: line.kind, change: line.change },
          ...{ name: line.name, fields: line.fields },
        })),
        pullRequests: readableIn(project, id, ended).map(
          ({ number, state }) => ({ number, state }),
        ),
        comments: codeOf(repository).commands.personComments(
          repository,
          account,
        ),
        onlyForQuestions: {
          decidedWithoutTheOwner: choices.aloneIn(
            project.id,
            choices.aside(project.id).runs,
          ),
          refusedRules: stores.lessons
            .refusedOf(project.id)
            .map(({ rule }) => rule.text),
        },
        how: howToPropose,
      }),
    );
  }

  // The comments that the agent names and that a person wrote, as "<pull>:<id>", and whether
  // the owner did.
  async function readNamed(
    project: DuckyProject,
    id: string,
    all: CompassSource[],
  ) {
    const pulls = [
      ...new Set(all.flatMap((s) => ("comment" in s ? [s.pull] : []))),
    ];
    const found = new Map<string, boolean>();
    if (!pulls.length) return found;
    const [ended, { account }] = await Promise.all([
      services.readEnded(project.repository),
      services.readCommenter(project.repository),
    ]);
    const allowed = new Set(
      readableIn(project, id, ended).map((p) => p.number),
    );
    await inBatches(
      pulls.filter((p) => allowed.has(p)),
      async (pull) => {
        const list = await services.readPersonComments(
          project.repository,
          pull,
        );
        for (const { id: comment, login } of list)
          found.set(
            `${pull}:${comment}`,
            login.toLowerCase() === account.toLowerCase(),
          );
      },
    );
    return found;
  }

  async function receive(id: string, answer: CompassAnswer): Promise<Answer> {
    const first = working(id);
    if (!first) return over();
    const { project } = first;
    const sources = compassKinds.flatMap((kind) =>
      (answer[kind] as { sources: CompassSource[] }[]).flatMap(
        (line) => line.sources,
      ),
    );
    const [files, titles, comments] = await Promise.all([
      readFiles(project),
      titlesOf(project),
      readNamed(project, id, sources),
    ]).catch(() => {
      throw new Refusal(
        502,
        "Ducky could not check these proposals. Send them again in a minute.",
      );
    });
    const found = working(id);
    if (!found) return over();
    const { base } = found.value;
    if (compassKinds.some((k) => files![k].version !== base![k])) {
      const reason =
        "The files changed on the default branch meanwhile. Propose again.";
      store.change(id, ["working"], {
        state: { kind: "stopped", at: now(), reason },
      });
      return over();
    }
    const { lines, problems, questions } = checkAnswer(answer, {
      ...{ comments, titles, files: files!, repository: project.repository },
      known: choices.known(project.id),
      refused: store.refusedOf(project.id),
    });
    if (problems.length)
      return {
        status: 400,
        body: {
          error:
            "Ducky did not take these proposals. Correct them and send all of them again.",
          problems,
          how: howToPropose,
        },
      };
    const isEmpty =
      !questions.length && compassKinds.every((k) => !answer[k].length);
    return store.change(id, ["working"], {
      ...{ ...lines, questions },
      state: { kind: isEmpty ? "empty" : "proposed", at: now() },
    })
      ? ok({ taken: true })
      : over();
  }

  type Decision = Extract<CompassRequest, { type: "decide" }>;

  async function decide(request: Decision): Promise<Answer> {
    const { answer, fields, id, line: lineId } = request;
    const project = projectOf(store.get(id)?.projectId);
    const find = () => {
      const value = store.get(id);
      const kind = compassKinds.find((k) =>
        value?.[k].some((l) => l.id === lineId && l.change !== "kept"),
      );
      return kind && { kind, value: value! };
    };
    const known = find();
    if (!project || !known) return refuse(404, gone);
    const schema = known.kind === "goals" ? goalFields : principleFields;
    if (fields) {
      if (!schema.safeParse(fields).success)
        return refuse(400, "Fill in each field, then try again.");
      const titles = await titlesOf(project).catch(() => {
        throw new Refusal(
          502,
          `Ducky could not compare this line with the titles in ${privateNames(meetsOwnLists(project))}. Try again.`,
        );
      });
      const leak = Object.values(fields)
        .flatMap((text) => leakIn(text, titles) ?? [])
        .at(0);
      if (leak)
        return refuse(
          400,
          `The line has ${leak}. Everybody who can read the repository would see it, so leave it out.`,
        );
    }
    const found = find();
    if (!found) return refuse(404, gone);
    const { kind, value } = found;
    const line = value[kind].find((l) => l.id === lineId)!;
    if (fields && line.change === "removed") return refuse(409, gone);
    const { next, today } = line.fields;
    const changed: CompassLine = {
      ...line,
      answer,
      fields: fields
        ? {
            ...fields,
            // What was measured stays as the command printed it.
            ...(kind === "goals" && { today, ...(next && { next }) }),
          }
        : line.fields,
    };
    const problem = answer === "accepted" && targetProblem(changed, kind);
    if (problem) return refuse(409, problem);
    return store.change(id, ["proposed"], {
      [kind]: value[kind].map((l) => (l.id === lineId ? changed : l)),
    })
      ? ok()
      : refuse(409, gone);
  }

  function order({
    id,
    kind,
    lines,
  }: Extract<CompassRequest, { type: "order" }>): Answer {
    const value = store.get(id);
    const own = new Map(value?.[kind].map((l) => [l.id, l]));
    const moved = [...new Set(lines)].flatMap((line) => own.get(line) ?? []);
    if (!value || moved.length !== own.size || lines.length !== own.size)
      return refuse(409, gone);
    return store.change(id, ["proposed"], { [kind]: moved })
      ? ok()
      : refuse(409, gone);
  }

  function answerQuestion({
    id,
    question,
    text,
  }: Extract<CompassRequest, { type: "answer" }>): Answer {
    const value = store.get(id);
    const asked = value?.questions.find((q) => q.id === question);
    if (!value || !asked) return refuse(404, gone);
    if (asked.answer)
      return refuse(409, "This question has an answer already.");
    const took = store.change(id, ["proposed", "applied"], {
      questions: value.questions.map((q) =>
        q.id === question ? { ...q, answer: text } : q,
      ),
    });
    if (!took) return refuse(409, gone);
    choices.record({
      ...{ id: "question:" + question, projectId: value.projectId, at: now() },
      kind: "question",
      asked: [asked.situation, ...asked.options.map((o) => "- " + o)].join(
        "\n",
      ),
      ...{ said: text, click: false },
    });
    return ok();
  }

  async function handle(request: CompassRequest): Promise<Answer> {
    switch (request.type) {
      case "propose":
        return turn(request.projectId, () => propose(request.projectId));
      case "decide":
        return decide(request);
      case "order":
        return order(request);
      case "answer":
        return answerQuestion(request);
      case "paths": {
        const { goals, principles, projectId } = request;
        if (!projectOf(projectId))
          return refuse(404, "This project is not in Ducky any more.");
        compass.setPaths(projectId, { principles, goals });
        return ok();
      }
      case "test":
        return turn(request.projectId, () => testing.begin(request));
      case "judge":
        return testing.judge(request);
      case "close":
        return engine.close(request.id);
      case "reopen":
        return engine.reopen(request.id);
    }
  }

  // The exact text of each file that an applied proposal writes.
  const textsOf = (
    value: Compass,
    before: Record<CompassKind, Pick<ProjectFile, "path" | "text">>,
  ) =>
    compassKinds
      .filter((kind) => changesFile(value[kind]))
      .map((kind) => ({
        path: before[kind].path,
        text: renderCompass(before[kind].text, linesAfter(value[kind]), kind),
      }));

  const isStale = ({ base }: Compass, files?: ProjectFiles) =>
    !files || compassKinds.some((k) => files[k].version !== base?.[k]);

  // What the launch of the agent that writes the accepted lines needs.
  async function applying(id: string, launchId: string) {
    const value = store.get(id);
    const project = projectOf(value?.projectId);
    const { gate, lesson } = engine.applying(id, launchId);
    if (!value || !project || !gate || !lesson) return {};
    const files = await readFiles(project);
    const texts = files && textsOf(value, files);
    return {
      gate: () =>
        gate() ??
        (isStale(value, files)
          ? "The files changed on the default branch since these proposals. Close them, then propose again."
          : undefined),
      lesson: {
        ...lesson,
        fill: (prompt: string) => fillFiles(prompt, texts ?? []),
        keep() {
          const undo = lesson.keep();
          // The final check compares with these files, whatever the owner chooses later.
          store.change(id, ["applied"], {
            paths: {
              principles: files!.principles.path,
              goals: files!.goals.path,
            },
          });
          return undo;
        },
      },
    };
  }

  // The accepted lines of a launch, for its final check. Undefined for the rules of a lesson.
  async function writtenBy(id: string) {
    const value = store.get(id);
    const project = projectOf(value?.projectId);
    if (!value?.base || !project) return;
    const paths = value.paths ?? compass.pathsOf(value.projectId);
    const read = async (kind: CompassKind) => ({
      path: paths[kind],
      text: await services.git.textAt(
        rootOfWork(projects, project, id),
        value.base!.commit,
        paths[kind],
      ),
    });
    const [principles, goals] = await Promise.all(compassKinds.map(read));
    return {
      rules: asLesson(value, paths).rules,
      files: textsOf(value, { principles, goals }),
    };
  }

  async function view(projectId: string): Promise<Answer> {
    const project = projectOf(projectId);
    if (!project) return refuse(404, "This project is not in Ducky any more.");
    const files = await readFiles(project);
    if (!files) return refuse(409, "This needs a project with a code service.");
    const shown = (kind: CompassKind): CompassView["files"][CompassKind] => {
      const { found, path } = files[kind];
      const isReady = found.state === "ready";
      return {
        ...{ path, state: found.state },
        lines: isReady
          ? found.lines.map(({ fields, name }) => ({ name, fields }))
          : [],
        url:
          found.state === "missing"
            ? undefined
            : codeOf(project.repository).fileUrl(project.repository, path),
      };
    };
    const [proposal] = store.of(projectId);
    const known = choices.known(projectId);
    const named = [...(proposal?.principles ?? []), ...(proposal?.goals ?? [])]
      .flatMap((l) => l.sources)
      .flatMap((s) => s.choice ?? []);
    return ok({
      projectId,
      files: { principles: shown("principles"), goals: shown("goals") },
      counts: countsOf(
        ...([stores, choices, projectId] as const),
        shown("principles").lines.map((l) => l.name),
      ),
      kept: choices.aside(projectId).count,
      proposal: proposal?.state.kind === "closed" ? undefined : proposal,
      decisions: Object.fromEntries(
        [...new Set(named)].flatMap((id) => {
          const { asked, at, said } = known.get(id) ?? {};
          return said ? [[id, { asked: asked!, at: at!, said }]] : [];
        }),
      ),
      test: testing.shown(projectId, files.principles, proposal),
      testable:
        !!proposal &&
        isTestable(proposal, files.principles.version) &&
        changesFile(proposal.principles) &&
        linesAfter(proposal.principles).length > 0,
    } satisfies CompassView);
  }

  async function tick() {
    const live = store
      .list()
      .filter(({ state }) => ["waiting", "working"].includes(state.kind));
    const tests = testing.live();
    if (!live.length && !tests.length) return;
    const catalog = await directory();
    for (const { id, projectId } of live)
      if (!engine.isStarting(id))
        await turn(projectId, async () => {
          const value = store.get(id);
          if (value?.state.kind === "working")
            await engine.follow(value, catalog);
          // Only a click starts one, so nothing goes on after a crash.
          else if (value?.state.kind === "waiting")
            store.change(id, ["waiting"], {
              state: {
                ...{ kind: "stopped", at: now() },
                reason: "The start was interrupted.",
              },
            });
        });
    for (const test of tests) await testing.follow(test, catalog);
  }

  return {
    ...{ applying, handle, tick, view, writtenBy },
    // The work of a key: a proposal, or one of the two agents of a test.
    find: (key: string) => engine.find(key) ?? testing.find(key),
    describe: (id: string) =>
      store.get(id) ? describe(id) : testing.describe(id),
    async receive(id: string, value: unknown) {
      const take = store.get(id)
        ? expected(compassAnswer, howToPropose, (v) => receive(id, v))
        : testing.expects(id);
      return take ? take(value) : over();
    },
    shown(visible: Pick<DuckyProject, "id">[]): Snapshot["compass"] {
      return visible.flatMap(({ id: projectId }): CompassHead[] => {
        const [last] = store.of(projectId);
        const test = stores.compass.tests.of(projectId).at(0)?.state.kind;
        if (!last || last.state.kind === "closed")
          return test ? [{ projectId, waits: 0, test }] : [];
        const { state } = last;
        const waits =
          state.kind === "proposed"
            ? toDecide(last).length +
              last.questions.filter((q) => !q.answer).length
            : 0;
        return [
          {
            ...{ projectId, id: last.id, state: state.kind, waits, test },
            launch: state.kind === "applied" ? state.launch : undefined,
            at: "at" in state ? state.at : undefined,
          },
        ];
      });
    },
  };
}

export type CompassEngine = ReturnType<typeof createCompass>;

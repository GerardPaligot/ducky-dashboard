// What the comments of the reviewers teach. An agent reads those of the merged pull
// requests and proposes rules, Ducky checks and counts them, and the owner decides.
import { pullAt } from "../shared/links.ts";
import { codeName, codeOf, privateNames } from "../services/index.ts";
import { randomUUID } from "node:crypto";
import {
  acceptedIn,
  applyProblem,
  fillLesson,
  isLearning,
  leakIn,
  learnerOf,
  neededFor,
  noLearner,
  stillWritten,
  sameWords,
} from "../shared/lessons.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { commenter } from "../shared/schema/comments.ts";
import {
  cameBack,
  mostPulls,
  mostRules,
  weeklyPulls,
  type Lesson,
  type LessonAnswer,
  type LessonComment,
  type LessonRequest,
  type LessonRule,
  type RefusedRule,
} from "../shared/schema/lessons.ts";
import { type LocalFinding } from "../shared/schema/local.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { pausedReason } from "../shared/services.ts";
import { withoutAddresses } from "./leads.ts";
import { findLinked } from "./linked.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { createProposals, now, type Proposing } from "./proposals.ts";
import { Refusal } from "./refusal.ts";
import { fateIn, fateOf } from "./results-findings.ts";
import { ok, over, refuse, type Answer } from "./route.ts";
import { type Held, type Slots } from "./slots.ts";
import { inBatches } from "./sources/cache.ts";
import { type Merged } from "./sources/roles.ts";
import { explain } from "./sources/problems.ts";
import { type Stores } from "./storage/index.ts";
import { readTitles } from "./titles.ts";

const week = 7 * 24 * 60 * 60_000;

// How often Ducky counts the merged pull requests of a project that learns every week.
const countedEvery = 60 * 60_000;

const gone = "These proposals are not there any more. Refresh the page.";

export const howToTeach = {
  send: 'JSON: {"rules":[…],"again":[…]}. `again` is optional.',
  add: {
    type: "add",
    how: '"test", "check" or "text"',
    text: "The rule, in one or two short sentences.",
    file: "The path where it goes, inside the repository.",
    comments: ["<id>"],
  },
  remove: { type: "remove", text: "…", file: "…", reason: "…" },
  again: { id: "<id of a refused rule>", comments: ["<id>"] },
  rules: [
    `There are ${mostRules} rules at most. Without any, send {"rules":[]}.`,
    `The comments of a new rule are fixed, and from at least ${cameBack} pull requests.`,
    "Ducky counts the comments and the pull requests, and makes the links.",
  ],
};

type Known = LessonComment & {
  result: ReturnType<typeof fateOf>;
  kind?: LocalFinding["kind"];
  // Only for one of a review in Ducky, because the service of the code does not have it.
  finding?: LocalFinding;
};

type Problem = { at: string; problem: string };

const merged = (...lists: LessonComment[][]) => [
  ...new Map(lists.flat().map((c) => [c.id, c])).values(),
];

const commentsOf = (rule: LessonRule) =>
  rule.type === "add" ? rule.comments : [];

// What the store keeps once the owner decided.
function decisionsOf({ projectId, rules }: Lesson) {
  return {
    refused: rules
      .filter((r) => r.answer === "refused")
      .map((rule): RefusedRule => {
        const comments = commentsOf(rule);
        return {
          ...{ id: rule.id, projectId, comments, count: comments.length },
          rule: { ...rule, answer: undefined },
        };
      }),
    forget: acceptedIn({ rules }).map((r) => r.id),
  };
}

// The refusals that only Apply kept. One that came back was refused before too.
const undone = ({ rules }: Pick<Lesson, "rules">) =>
  rules.flatMap((r) =>
    r.answer === "refused" && !("again" in r && r.again) ? [r.id] : [],
  );

export function createLessons(
  deps: Proposing & { stores: Stores },
  slots: Slots,
  recent: () => Promise<Snapshot>,
) {
  const { directory, services, stores } = deps;
  const { bots, lessons, local, projects, workflows } = stores;
  // When the merged pull requests of each project were last counted.
  const counted = new Map<string, number>();

  const engine = createProposals(deps, {
    name: "lessons",
    use: "lesson-finder",
    store: lessons,
    botOf: learnerOf,
    fill: fillLesson,
    decided: decisionsOf,
    undone,
    parts: ({ rules }) => rules,
    problem: (value) =>
      applyProblem(value ?? { rules: [], state: { kind: "working" } }),
    written: (value) => ({ value }),
    texts: {
      ...{ gone, works: stillWritten.works, left: stillWritten.left },
      unchecked:
        "Ducky could not check if a pull request has the accepted rules.",
      writing: "An agent still writes these rules.",
      changed:
        "The rules changed. Refresh the page and check the prompt again.",
      has: (pull) => `#${pull} has these rules already.`,
    },
  });
  const { begin, follow, isStarting, prepare, requestOf, turn, unwritten } =
    engine;
  const { working } = engine;

  // The pull requests that were merged since the last time that an agent answered, the
  // latest first.
  async function mergedSince({
    id,
    repository,
  }: Pick<DuckyProject, "id" | "repository">): Promise<Merged[]> {
    const read = Math.max(
      0,
      ...lessons.of(id).flatMap((l) => (l.read ? [Date.parse(l.read)] : [])),
    );
    const found = await services.readMergedTimes(repository);
    return found
      .filter((p) => Date.parse(p.mergedAt) > read)
      .slice(0, mostPulls);
  }

  // Starts one of the week, unless it has to wait for its place or its account.
  const startWeekly = (
    value: Lesson,
    project: DuckyProject,
    catalog: Catalog,
    bot: Bot,
    pulls: Merged[],
  ) =>
    engine.start(...([value, project, catalog, bot, { pulls }] as const), {
      gate: () =>
        lessons.weekly().includes(project.id)
          ? undefined
          : "It was turned off.",
      held: () =>
        slots.held(catalog, {
          launcher: requestOf(value.id, project.id, bot),
          ...{ id: value.id, owner: value.id, sourceId: project.sourceId },
        }),
    });

  async function learn(projectId: string): Promise<Answer> {
    const catalog = await directory();
    const found = prepare(catalog, projectId);
    if ("status" in found) return found;
    const { bot, project } = found;
    const [last] = lessons.of(projectId);
    if (last?.state.kind === "working" || (last && isStarting(last.id)))
      return refuse(409, "An agent already reads the reviews of this project.");
    if (last?.state.kind === "proposed")
      return refuse(409, "Decide about the proposals first, or close them.");
    const hides = last && (await unwritten(last, project, catalog));
    if (hides) return refuse(409, hides);
    if (!bot) return refuse(409, noLearner);
    const pulls = await mergedSince(project).catch((error: unknown) => {
      throw new Refusal(
        502,
        "Ducky could not read the merged pull requests. " +
          explain(codeName(project.repository), error),
      );
    });
    if (pulls.length < cameBack)
      return refuse(
        409,
        `${pulls.length || "No"} pull request${pulls.length === 1 ? " was" : "s were"} merged since the last time. A problem has to come back in ${cameBack} of them, so there is nothing to learn yet.`,
      );
    // The click of the owner takes the place of the one of the week that waits.
    if (last?.state.kind === "waiting") lessons.remove(last.id);
    const value: Lesson = {
      ...{ id: randomUUID(), projectId, createdAt: now() },
      ...{ pulls: [], rules: [], state: { kind: "waiting" } },
    };
    return begin(value, project, catalog, bot, { pulls });
  }

  // Starts one of the week once it has a place.
  async function advance(value: Lesson, catalog: Catalog) {
    const { id, projectId, state, weekly } = value;
    if (state.kind !== "waiting" || isStarting(id)) return;
    const stop = (reason: string) =>
      lessons.change(id, ["waiting"], {
        state: { kind: "stopped", at: now(), reason },
      });
    if (!weekly) return stop("The start was interrupted.");
    const since = state.queue?.since ?? now();
    const wait = ({ note, ...queue }: Pick<Held, "note"> & Partial<Held>) =>
      lessons.change(id, ["waiting"], {
        state: { kind: "waiting", note, queue: { since, ...queue } },
      });
    const project = findLinked(projects, catalog, projectId);
    if ("status" in project)
      return project.status === 404
        ? lessons.remove(id)
        : wait({ note: project.body.error });
    const paused = pausedReason(project, "code");
    if (paused) return wait({ note: paused });
    const bot = learnerOf(bots.list(), project.sourceId);
    if (!bot) return stop(noLearner);
    const held = slots.held(catalog, {
      ...{ id, launcher: requestOf(id, projectId, bot), owner: id },
      sourceId: project.sourceId,
    });
    if (held) return wait(held);
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release) return wait({ note: "Ducky is restarting for an update." });
    try {
      const pulls = await mergedSince(project);
      const answer = await startWeekly(value, project, catalog, bot, pulls);
      // The owner turned it off during the start. An agent that works goes on.
      if (!lessons.weekly().includes(projectId)) {
        if (lessons.get(id)?.state.kind === "waiting") lessons.remove(id);
      } else if ("note" in answer) wait(answer);
      else if (answer.status !== 200) {
        const { error } = answer.body as { error: string };
        if (answer.status === 502) wait({ note: error });
        else stop(error);
      }
    } catch {
      wait({ note: "Ducky could not check everything that it needs." });
    } finally {
      release();
    }
  }

  const isDue = (projectId: string) => {
    const [last] = lessons.of(projectId);
    return (
      Date.now() - (counted.get(projectId) ?? 0) >= countedEvery &&
      (!last ||
        (!isLearning(last) &&
          last.state.kind !== "proposed" &&
          Date.now() - Date.parse(last.createdAt) >= week))
    );
  };

  async function tick() {
    const weekly = new Set(
      // The last points of the hour are for work that somebody waits for.
      services.limits.level() === "reserve" ? [] : lessons.weekly(),
    );
    const due = projects
      .list()
      .filter(
        (p) => weekly.has(p.id) && isDue(p.id) && !pausedReason(p, "code"),
      );
    for (const project of due)
      await turn(project.id, async () => {
        if (!isDue(project.id)) return;
        counted.set(project.id, Date.now());
        const [last] = lessons.of(project.id);
        try {
          const found = await mergedSince(project);
          if (found.length < weeklyPulls) return;
          if (last && (await unwritten(last, project, await directory())))
            return;
        } catch {
          // Nobody knows how many there are, so the next check asks again.
          counted.delete(project.id);
          return;
        }
        // The owner can have turned it off meanwhile.
        if (!lessons.weekly().includes(project.id)) return;
        const createdAt = now();
        lessons.add({
          ...{ id: randomUUID(), projectId: project.id, createdAt },
          ...{ weekly: true, pulls: [], rules: [] },
          state: { kind: "waiting", queue: { since: createdAt } },
        });
      });
    const live = lessons.list().filter(isLearning);
    if (!live.length) return;
    const catalog = await directory();
    // The one that waited the longest first.
    for (const { id, projectId } of live)
      // A click of the owner can take long, and must not hold up the other checks.
      if (!isStarting(id))
        await turn(projectId, async () => {
          // It can have changed since the start of this check.
          const value = lessons.get(id);
          if (value?.state.kind === "working") await follow(value, catalog);
          else if (value?.state.kind === "waiting")
            await advance(value, catalog);
        });
  }

  // The robot comments of its pull requests. A thread where a person wrote is not here.
  // All of them or none, because the next agent does not read these pull requests again.
  async function readComments(
    { id, projectId, pulls }: Lesson,
    { repository }: DuckyProject,
  ) {
    const comments = workflows.inDucky().flatMap((run): Known[] => {
      const pull = run.pull?.number;
      if (run.projectId !== projectId || !pulls.some((p) => p.number === pull))
        return [];
      // Without its text, it teaches nothing any more.
      return local
        .findings(run.id)
        .filter((f) => f.text !== undefined)
        .map((finding) => ({
          ...{ id: finding.id, pull: pull!, finding },
          ...{ result: fateIn(finding), kind: finding.kind },
        }));
    });
    await inBatches(pulls, async ({ mergedAt, number }) => {
      const { threads } = await services.readFindings(
        ...([repository, number, `lesson ${id} ${mergedAt}`] as const),
        // No older copy has this stamp.
        () => {},
      );
      for (const thread of threads)
        if (thread.robot)
          comments.push({
            ...{ id: thread.id, pull: number, result: fateOf(thread) },
            kind: thread.kind,
          });
    });
    return comments;
  }

  // What the agent reads before it proposes something.
  async function describe(id: string): Promise<Answer> {
    const found = working(id);
    if (!found) return over();
    const { project, value } = found;
    const { repository } = project;
    const [comments, { account }] = await Promise.all([
      readComments(value, project),
      services.readCommenter(repository),
    ]).catch((error: unknown) => {
      throw new Refusal(
        502,
        "Ducky could not read all the comments. Ask again in a minute. " +
          explain(codeName(project.repository), error),
      );
    });
    // It becomes a part of a command.
    if (!commenter.shape.account.safeParse(account).success)
      throw Error("Unknown account");
    const byPull = Map.groupBy(comments, (c) => c.pull);
    const refused = lessons.refusedOf(project.id);
    return ok(
      withoutAddresses({
        readAt: now(),
        repository,
        read: codeOf(repository).commands.ownComments(repository, account),
        // Only where there is one, so that the other projects read what they always did.
        ...(comments.some((c) => c.finding) && {
          inDucky: `A comment with a \`text\` here is from a review in Ducky. ${codeName(repository)} does not have it, so read it here.`,
        }),
        pullRequests: value.pulls.flatMap(({ number }) => {
          const own = byPull.get(number);
          return own
            ? [
                {
                  number,
                  url: pullAt(repository, number),
                  comments: own.map(({ finding, id, kind, result }) => ({
                    ...{ id, kind, result, fixed: result === "fixed" },
                    ...(finding && {
                      ...{ file: finding.file, line: finding.line },
                      ...{ type: finding.type, text: finding.text },
                      refusedBecause:
                        finding.answer?.kind === "refused"
                          ? finding.answer.reason
                          : undefined,
                    }),
                  })),
                },
              ]
            : [];
        }),
        withoutComments: value.pulls
          .map((p) => p.number)
          .filter((n) => !byPull.has(n)),
        refusedRules: refused.map(({ comments, id, rule }) => ({
          ...{ id, type: rule.type, text: rule.text, file: rule.file },
          comments: comments.length,
        })),
        how: howToTeach,
      }),
    );
  }

  const titles = (project: DuckyProject) =>
    readTitles(services, stores, recent, project);

  async function receive(id: string, answer: LessonAnswer): Promise<Answer> {
    const found = working(id);
    if (!found) return over();
    const { project, value } = found;
    const [comments, hidden] = await Promise.all([
      readComments(value, project),
      titles(project),
    ]).catch(() => {
      throw new Refusal(
        502,
        "Ducky could not check these proposals. Send them again in a minute.",
      );
    });
    const known = new Map(comments.map((c) => [c.id, c]));
    const problems: Problem[] = [];
    const add = (at: string, problem: string) => problems.push({ at, problem });
    const cite = (at: string, ids: LessonComment["id"][]) =>
      [...new Set(ids)].flatMap((id): LessonComment[] => {
        const comment = known.get(id);
        if (comment?.result === "fixed") return [{ id, pull: comment.pull }];
        add(
          at,
          comment
            ? `The comment ${id} was not fixed.`
            : `The comment ${id} is not in the list of Ducky.`,
        );
        return [];
      });
    const refused = lessons.refusedOf(project.id);
    const proposed = answer.rules.map((rule, i): LessonRule => {
      const at = "rules." + i;
      const { file, text } = rule;
      const reason = rule.type === "remove" ? rule.reason : "";
      for (const [field, words] of Object.entries({ file, reason, text })) {
        const leak = leakIn(words, hidden);
        if (leak) add(`${at}.${field}`, `It has ${leak}. Leave that out.`);
      }
      const same = (other: { type: string; text: string }) =>
        other.type === rule.type && sameWords(other.text, rule.text);
      if (answer.rules.slice(0, i).some(same))
        add(at, "It is the same as an earlier one.");
      const before = refused.find((r) => same(r.rule));
      if (before)
        add(
          at,
          `The owner refused this rule. Send its comments in \`again\` with the ID ${before.id}.`,
        );
      if (rule.type === "remove") return { ...rule, id: randomUUID() };
      const cited = cite(at + ".comments", rule.comments);
      const pulls = new Set(cited.map((c) => c.pull)).size;
      if (pulls < cameBack)
        add(
          at + ".comments",
          `The problem came back in ${pulls} pull request${pulls === 1 ? "" : "s"}, and ${cameBack} are needed.`,
        );
      return { ...rule, comments: cited, id: randomUUID() };
    });
    const grown = (answer.again ?? []).flatMap((more, i): RefusedRule[] => {
      const at = "again." + i;
      const before = refused.find((r) => r.id === more.id);
      if (!before) add(at + ".id", "No refused rule has this ID.");
      const cited = cite(at + ".comments", more.comments);
      return before
        ? [{ ...before, comments: merged(before.comments, cited) }]
        : [];
    });
    if (problems.length)
      return {
        status: 400,
        body: {
          error:
            "Ducky did not take these proposals. Correct them and send all of them again.",
          problems,
          how: howToTeach,
        },
      };
    // Twice as many comments are about these now. One without a place comes the next time.
    const back = refused
      .map((r) => grown.find((g) => g.id === r.id) ?? r)
      .flatMap(({ comments, count, id, rule }): LessonRule[] =>
        rule.type === "add" && comments.length >= neededFor({ count })
          ? [{ ...rule, id, comments, again: true }]
          : [],
      );
    const rules = [...proposed, ...back].slice(0, mostRules);
    const took = lessons.change(
      id,
      ["working"],
      {
        rules,
        read: value.pulls[0]?.mergedAt,
        state: { kind: rules.length ? "proposed" : "empty", at: now() },
      },
      { refused: grown },
    );
    return took ? ok({ taken: true, rules: rules.length }) : over();
  }

  async function decide({
    answer,
    id,
    rule: ruleId,
    text,
  }: Extract<LessonRequest, { type: "decide" }>): Promise<Answer> {
    const known = lessons.get(id);
    const project = projects.list().find((p) => p.id === known?.projectId);
    if (!project) return refuse(404, gone);
    // Ducky checked the words of the agent when they came.
    if (text !== undefined) {
      const hidden = await titles(project).catch(() => {
        throw new Refusal(
          502,
          `Ducky could not compare this rule with the titles in ${privateNames()}. Try again.`,
        );
      });
      const leak = leakIn(text, hidden);
      if (leak)
        return refuse(
          400,
          `The rule has ${leak}. Everybody who can read the repository would see it, so leave it out.`,
        );
    }
    const value = lessons.get(id);
    if (!value?.rules.some((r) => r.id === ruleId)) return refuse(404, gone);
    return lessons.change(id, ["proposed"], {
      rules: value.rules.map((r) =>
        r.id === ruleId ? { ...r, answer, text: text ?? r.text } : r,
      ),
    })
      ? ok()
      : refuse(409, gone);
  }

  async function handle(request: LessonRequest): Promise<Answer> {
    switch (request.type) {
      case "learn":
        return turn(request.projectId, () => learn(request.projectId));
      case "weekly": {
        const { on, projectId } = request;
        if (!projects.list().some((p) => p.id === projectId))
          return refuse(404, "This project is not in Ducky any more.");
        lessons.setWeekly(projectId, on);
        counted.delete(projectId);
        const [last] = lessons.of(projectId);
        if (!on && last?.weekly && !isStarting(last.id))
          if (last.state.kind === "waiting") lessons.remove(last.id);
        return ok();
      }
      case "decide":
        return decide(request);
      case "reopen":
        return engine.reopen(request.id);
      case "close":
        return engine.close(request.id);
    }
  }

  return {
    applying: engine.applying,
    describe,
    handle,
    receive,
    tick,
    find: engine.find,
    shown(visible: Pick<DuckyProject, "id">[]): Snapshot["lessons"] {
      const linked = new Set(visible.map((p) => p.id));
      return {
        list: lessons
          .list()
          .filter((l) => linked.has(l.projectId) && l.state.kind !== "closed"),
        weekly: lessons.weekly().filter((id) => linked.has(id)),
      };
    },
  };
}

export type LessonEngine = ReturnType<typeof createLessons>;

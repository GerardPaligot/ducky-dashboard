// What the comments of the reviewers teach. An agent reads those of the merged pull
// requests and proposes rules, Ducky checks and counts them, and the owner decides.
import { pullAt } from "../shared/links.ts";
import { codeName, codeOf, privateNames } from "../services/index.ts";
import { randomUUID } from "node:crypto";
import {
  acceptedIn,
  applyProblem,
  copiesWords,
  isLearning,
  leakIn,
  learnerOf,
  lessonMethod,
  merged,
  noLearner,
  stillWritten,
  sameWords,
} from "../shared/lessons.ts";
import { commenter } from "../shared/schema/comments.ts";
import {
  cameBack,
  correctedTwice,
  mostPulls,
  mostRules,
  weeklyPulls,
  type Lesson,
  type LessonAnswer,
  type LessonComment,
  type LessonCorrection,
  type LessonRequest,
  type LessonRule,
  type RefusedRule,
} from "../shared/schema/lessons.ts";
import { type LocalFinding } from "../shared/schema/local.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { withoutAddresses } from "./leads.ts";
import {
  createChanges,
  describeRules,
  howToFollow,
  readFollowed,
  toSave,
} from "./lessons-changes.ts";
import { createLearnedRules, findIn } from "./lessons-rules.ts";
import { rootOfWork } from "./located.ts";
import { type CorrectionEngine } from "./corrections.ts";
import {
  createProposals,
  now,
  readAfter,
  type Proposing,
} from "./proposals.ts";
import { createQueue } from "./proposals-queue.ts";
import { Refusal } from "./refusal.ts";
import { fateIn, fateOf } from "./results-findings.ts";
import { type createResults } from "./results.ts";
import { ok, over, refuse, type Answer } from "./route.ts";
import { type Slots } from "./slots.ts";
import { inBatches } from "./sources/cache.ts";
import { type Merged } from "./sources/roles.ts";
import { explain } from "./sources/problems.ts";
import { type Stores } from "./storage/index.ts";
import { createTeamLessons } from "./team-lessons.ts";
import { readTitles } from "./titles.ts";
import { meetsOwnLists } from "../shared/tasks.ts";

const week = 7 * 24 * 60 * 60_000;

const gone = "These proposals are not there any more. Refresh the page.";

export const howToTeach = {
  send: 'JSON: {"rules":[…],"again":[…],"followed":[…]}. `again` is optional.',
  add: {
    type: "add",
    how: '"structure", "type", "check", "test" or "text"',
    text: "The rule, in one or two short sentences.",
    why: 'Only for "text", and always there: why no check or test can do it, in one sentence.',
    file: "The path where it goes, inside the repository.",
    replaces: {
      file: "Optional. The file of a text that goes away because of this rule.",
      text: "That text.",
    },
    comments: ["<id>"],
    corrections: ["<id>"],
    changes:
      "Optional. The ID of the followed rule that this one takes the place of.",
    misses:
      "Only with `changes`, for a rule that is more than a text: what it does not see.",
  },
  remove: {
    ...{ type: "remove", text: "…", file: "…", reason: "…" },
    changes: "Optional. The ID of the followed rule that goes away.",
  },
  again: {
    ...{ id: "<id of a refused rule>", comments: ["<id>"] },
    corrections: ["<id>"],
  },
  followed: howToFollow.followed,
  rules: [
    `There are ${mostRules} rules at most. Without any, send {"rules":[]}.`,
    `A new rule has comments that are fixed, from at least ${cameBack} pull requests, or ${correctedTwice} corrections, or one correction with \`never\`.`,
    "`corrections` is what the owner wrote to change the work of a bot. `asked` is what it answers, if Ducky still knows it. Leave out a question, an answer and a new wish.",
    "No rule copies the words of the owner.",
    "Ducky counts the comments, the corrections and the pull requests, and makes the links.",
    ...howToFollow.rules,
  ],
};

type Known = LessonComment & {
  result: ReturnType<typeof fateOf>;
  kind?: LocalFinding["kind"];
  // Only for one of a review in Ducky, because the service of the code does not have it.
  finding?: LocalFinding;
};

type Problem = { at: string; problem: string };

const commentsOf = ({ comments = [] }: LessonRule) => comments;

const correctionsOf = (rule: LessonRule) =>
  rule.type === "add" ? (rule.corrections ?? []) : [];

// Whether the owner chose "Never again" for one of them since the refusal.
const isNever = (before: RefusedRule, { corrections = [] }: RefusedRule) =>
  corrections.some(
    (c) =>
      c.never &&
      !before.corrections?.some((known) => known.id === c.id && known.never),
  );

// What the store keeps once the owner decided.
function decisionsOf({ projectId, rules }: Lesson) {
  return {
    refused: rules
      .filter((r) => r.answer === "refused")
      .map((rule): RefusedRule => {
        const comments = commentsOf(rule);
        const corrections = correctionsOf(rule);
        return {
          ...{ id: rule.id, projectId, comments },
          ...(corrections.length && { corrections }),
          count: comments.length + corrections.length,
          rule: { ...rule, answer: undefined },
        };
      }),
    forget: acceptedIn({ rules }).map((r) => r.id),
  };
}

// The refusals that only Apply kept. One that came back was refused before too.
const undone = ({ rules }: Pick<Lesson, "rules">) =>
  rules.flatMap((r) => (r.answer === "refused" && !r.again ? [r.id] : []));

export function createLessons(
  deps: Proposing & { stores: Stores },
  slots: Slots,
  recent: () => Promise<Snapshot>,
  corrections: CorrectionEngine,
  resultEngine: Pick<ReturnType<typeof createResults>, "show">,
) {
  const { directory, services, stores } = deps;
  const { lessons, local, projects, workflows } = stores;

  const engine = createProposals(deps, {
    name: "lessons",
    use: "lesson-finder",
    store: lessons,
    botOf: learnerOf,
    fill: (prompt, address, key, { projectId }) => {
      const project = projects.list().find((p) => p.id === projectId);
      const { ownLists, repository = "" } = project ?? {};
      const { principles } = stores.compass.pathsOf(projectId);
      const own = { address, key, ownLists, principles, repository };
      return prompt + "\n" + lessonMethod(own);
    },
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
  const { begin, isStarting, prepare, turn, unwritten, working } = engine;
  const learned = createLearnedRules(deps, resultEngine, engine.pullWith);

  const titles = (project: DuckyProject) =>
    readTitles(services, stores, recent, project);
  const team = createTeamLessons(deps, learned, titles);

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

  const weekly = createQueue({ ...deps, slots }, engine, {
    store: lessons,
    isOn: (projectId) => lessons.weekly().includes(projectId),
    isAuto: (value) => !!value.weekly,
    botOf: learnerOf,
    missing: noLearner,
    mayStart: (_, last) =>
      !last ||
      (!isLearning(last) &&
        last.state.kind !== "proposed" &&
        Date.now() - Date.parse(last.createdAt) >= week),
    isEnough: async (project, last) =>
      (await mergedSince(project)).length >= weeklyPulls &&
      !(last && (await unwritten(last, project, await directory()))),
    create(projectId) {
      const createdAt = now();
      return {
        ...{ id: randomUUID(), projectId, createdAt },
        ...{ weekly: true as const, pulls: [], rules: [] },
        state: { kind: "waiting", queue: { since: createdAt } },
      };
    },
    begins: async (project) => ({ pulls: await mergedSince(project) }),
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
    const answered = lessons.of(projectId).find((l) => l.read);
    const hasPulls = pulls.length >= cameBack;
    if (!hasPulls && !corrections.areEnough(projectId, answered?.createdAt))
      return refuse(
        409,
        `${pulls.length || "No"} pull request${pulls.length === 1 ? " was" : "s were"} merged since the last time. A problem has to come back in ${cameBack} of them, and Ducky has no new corrections of you, so there is nothing to learn yet.`,
      );
    // The click of the owner takes the place of the one of the week that waits.
    if (last?.state.kind === "waiting") lessons.remove(last.id);
    const value: Lesson = {
      ...{ id: randomUUID(), projectId, createdAt: now() },
      ...{ pulls: [], rules: [], state: { kind: "waiting" } },
    };
    // Too few of them wait for the next lesson.
    const own = { pulls: hasPulls ? pulls : [] };
    return begin(value, project, catalog, bot, own);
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
    const waits = await learned.follow(project);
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
    const followedRules = describeRules(learned.all(project.id), waits);
    const teamRules = await team.describe(project, followedRules);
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
        corrections: corrections.forPrompt(project.id),
        refusedRules: refused.map(({ comments, corrections, id, rule }) => ({
          ...{ id, type: rule.type, text: rule.text, file: rule.file },
          ...{ comments: comments.length, corrections: corrections?.length },
          changes: rule.changes,
        })),
        ...(followedRules.length && { followedRules }),
        ...(teamRules && { teamRules }),
        how: howToTeach,
      }),
    );
  }

  async function receive(id: string, answer: LessonAnswer): Promise<Answer> {
    const found = working(id);
    if (!found) return over();
    const { project, value } = found;
    const unchecked = () => {
      throw new Refusal(
        502,
        "Ducky could not check these proposals. Send them again in a minute.",
      );
    };
    const waits = await learned.follow(project);
    const [comments, hidden] = await Promise.all([
      readComments(value, project),
      titles(project),
    ]).catch(unchecked);
    const known = new Map(comments.map((c) => [c.id, c]));
    const problems: Problem[] = [];
    const add = (at: string, problem: string) => problems.push({ at, problem });
    const written = corrections.known(project.id);
    const citeOwn = (at: string, ids: string[] = []) =>
      [...new Set(ids)].flatMap((id): LessonCorrection[] => {
        const found = written.get(id);
        if (!found)
          add(at, `The correction ${id} is not in the list of Ducky.`);
        return found ? [found.cited] : [];
      });
    const cite = (at: string, ids: LessonComment["id"][] = []) =>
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
    const refusal = (): Answer => ({
      status: 400,
      body: {
        error:
          "Ducky did not take these proposals. Correct them and send all of them again.",
        problems,
        how: howToTeach,
      },
    });
    const said = await readFollowed(
      ...([answer.followed ?? [], learned.all(project.id), cite] as const),
      () => findIn(services, rootOfWork(projects, project, id)),
      ...([hidden, add] as const),
    ).catch(unchecked);
    // The numbers of the rules need all of it.
    if (problems.length) return refusal();
    const counted = await learned.count(
      ...([project, value] as const),
      said.filter((s) => s.said.place),
    );
    const refused = lessons.refusedOf(project.id);
    const checkBorrowed = team.borrowed(project);
    const changes = createChanges(said, counted, waits, refused, add);
    const proposed = answer.rules.map((rule, i): LessonRule => {
      const at = "rules." + i;
      changes.check(rule, at);
      // Ducky puts its own words in the removal of a followed rule.
      const { file, text } =
        rule.type === "remove" && rule.changes ? { file: "", text: "" } : rule;
      const {
        misses = "",
        replaces,
        why = "",
      } = rule.type === "add" ? rule : {};
      const fields = {
        ...{ file, text, why, misses },
        reason: rule.type === "remove" ? rule.reason : "",
        "replaces.file": replaces?.file ?? "",
        "replaces.text": replaces?.text ?? "",
      };
      for (const [field, words] of Object.entries(fields)) {
        const leak = leakIn(words, hidden);
        if (leak) add(`${at}.${field}`, `It has ${leak}. Leave that out.`);
      }
      // Never which words, because the agent has to find its own.
      const { "replaces.text": replaced } = fields;
      const shown = { text, why, misses, "replaces.text": replaced };
      for (const [field, words] of Object.entries(shown)) {
        if ([...written.values()].some(({ said }) => copiesWords(words, said)))
          add(
            `${at}.${field}`,
            "It copies words of the owner. Say it in your own words.",
          );
        checkBorrowed(`${at}.${field}`, words, add);
      }
      const same = (other: { type: string; text: string }) =>
        other.type === rule.type && sameWords(other.text, rule.text);
      if (answer.rules.slice(0, i).some(same))
        add(at, "It is the same as an earlier one.");
      const before = refused.find((r) => same(r.rule));
      if (before && !changes.isRefused(rule.changes))
        add(
          at,
          `The owner refused this rule. Send what is new about it in \`again\` with the ID ${before.id}.`,
        );
      const old = changes.behind(rule.changes);
      if (rule.type === "remove")
        return changes.fill({
          ...rule,
          id: randomUUID(),
          comments: old?.comments,
        });
      changes.checkComments(at + ".comments", rule.comments, rule.changes);
      const cited = cite(at + ".comments", rule.comments);
      const own = citeOwn(at + ".corrections", rule.corrections);
      const pulls = new Set(cited.map((c) => c.pull)).size;
      const isCorrected =
        own.length >= correctedTwice || own.some((c) => c.never);
      if (!old?.isBack && pulls < cameBack && !isCorrected)
        add(
          at + (rule.comments ? ".comments" : ".corrections"),
          `The problem came back in ${pulls} pull request${pulls === 1 ? "" : "s"}, and ${cameBack} are needed.${own.length ? ` Or ${correctedTwice} corrections of the owner, or one with \`never\`.` : ""}`,
        );
      return changes.fill({
        ...{ ...rule, id: randomUUID() },
        comments: merged(cited, old?.comments ?? []),
        corrections: own.length ? own : undefined,
      });
    });
    const told = (answer.again ?? []).flatMap((more, i): RefusedRule[] => {
      const at = "again." + i;
      const before = refused.find((r) => r.id === more.id);
      if (!before) add(at + ".id", "No refused rule has this ID.");
      const { changes: changed } = before?.rule ?? {};
      changes.checkComments(at + ".comments", more.comments, changed);
      const cited = cite(at + ".comments", more.comments);
      const own = citeOwn(at + ".corrections", more.corrections);
      if (!before) return [];
      const all = merged(before.corrections ?? [], own);
      return [
        {
          ...{ ...before, comments: merged(before.comments, cited) },
          corrections: all.length ? all : undefined,
        },
      ];
    });
    const grown = changes.grown(
      refused.map((before) => told.find((g) => g.id === before.id) ?? before),
    );
    // Twice as much is about these now, or "Never again". One without a place comes the next
    // time.
    const back = grown
      .filter((value) => {
        const before = refused.find((r) => r.id === value.id)!;
        // A removal of something else never comes back.
        const can = value.rule.type === "add" || !!value.rule.changes;
        return can && (changes.isDue(value) || isNever(before, value));
      })
      .map(({ comments, corrections = [], id, rule }) =>
        changes.fill({
          ...{ ...rule, id, comments, again: true },
          ...(rule.type === "add" && { corrections }),
        }),
      );
    const [due, others] = [true, false].map((of) =>
      back.filter((r) => !!r.changes === of).slice(0, mostRules),
    );
    changes.checkPlaces(due.length, proposed.length);
    const works = counted.filter((c) => c.state !== "back").map((c) => c.id);
    const learnedToo = await team.check(project, answer.team, works, add);
    if (problems.length) return refusal();
    const rules = [
      ...proposed.filter((r) => r.changes),
      ...due,
      ...proposed.filter((r) => !r.changes),
      ...others,
    ].slice(0, mostRules);
    // The next agent has to name "Never again" once more for one without a place.
    const kept = grown.map((now): RefusedRule => {
      const before = refused.find((r) => r.id === now.id)!;
      return isNever(before, now) && !rules.some((r) => r.id === now.id)
        ? { ...now, corrections: before.corrections }
        : now;
    });
    const took = lessons.change(
      id,
      ["working"],
      {
        rules,
        read: readAfter(value.pulls, lessons.of(project.id)),
        state: { kind: rules.length ? "proposed" : "empty", at: now() },
      },
      {
        refused: kept,
        // Their rule is gone.
        forget: refused.flatMap(({ id }) =>
          grown.some((g) => g.id === id) ? [] : [id],
        ),
        looks: counted.map((c) => c.look),
        rules: toSave(said, counted),
        team: team.place(project, learnedToo),
      },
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
          `Ducky could not compare this rule with the titles in ${privateNames(meetsOwnLists(project))}. Try again.`,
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
        weekly.forget(projectId);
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
      case "never":
        return corrections.setNever(
          ...([request.projectId, request.correction, request.on] as const),
        );
    }
  }

  return {
    applying: engine.applying,
    describe,
    handle,
    receive,
    async tick() {
      team.settle();
      await weekly.tick();
      await learned.tick();
    },
    // The merged rules of a project, for the page.
    rulesOf: learned.shown,
    rulesInProject: learned.rulesInProject,
    // The lessons for the whole team.
    team,
    find: engine.find,
    shown(visible: Pick<DuckyProject, "id">[]): Snapshot["lessons"] {
      const linked = new Set(visible.map((p) => p.id));
      const waiting = team.waiting();
      const followed = visible.flatMap(({ id: projectId }) => {
        const states = learned.states(projectId);
        return states ? [{ projectId, states }] : [];
      });
      return {
        list: lessons
          .list()
          .filter((l) => linked.has(l.projectId) && l.state.kind !== "closed"),
        weekly: lessons.weekly().filter((id) => linked.has(id)),
        ...(followed.length && { followed }),
        ...(waiting && { team: waiting }),
      };
    },
  };
}

export type LessonEngine = ReturnType<typeof createLessons>;

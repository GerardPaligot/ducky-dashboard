// What the comments of the reviewers teach. An agent reads those of the merged pull
// requests and proposes rules, Ducky checks and counts them, and the owner decides.
import { randomBytes, randomUUID } from "node:crypto";
import { launchBranch, launchPrompt } from "../shared/launch.ts";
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
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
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
import { launch, type Planning } from "./launch.ts";
import { hashOf, withoutAddresses } from "./leads.ts";
import { findLinked } from "./linked.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { fateIn, fateOf } from "./results.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { type Held, type Slots } from "./slots.ts";
import { inBatches } from "./sources/cache.ts";
import { type Merged } from "../services/github/merged.ts";
import { explain } from "./sources/problems.ts";
import { type Stores } from "./storage/index.ts";
import { readTitles } from "./titles.ts";
import { type createWorkflows } from "./workflows.ts";
import { alone } from "./worktrees.ts";

const week = 7 * 24 * 60 * 60_000;

// How often Ducky counts the merged pull requests of a project that learns every week.
const countedEvery = 60 * 60_000;

const now = () => new Date().toISOString();

const gone = "These proposals are not there any more. Refresh the page.";

const over = () =>
  refuse(401, "This work is over, so its answer changes nothing. Stop here.");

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

// Only comments that end with 🤖 and that the account of the owner wrote, so the text of
// other people never reaches the agent.
const readWith = (repository: string, account: string) =>
  `gh api --paginate "repos/${repository}/pulls/<number>/comments?per_page=100" --jq '.[] | select(.user.login == "${account}" and (.body | test("🤖\\\\s*\\\\z"))) | {id, answerTo: .in_reply_to_id, path, line, body}'`;

type Known = LessonComment & {
  result: ReturnType<typeof fateOf>;
  // Only for one of a review in Ducky, because GitHub does not have it.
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
  services: Services,
  stores: Stores,
  slots: Slots,
  turnOf: ReturnType<typeof createWorkflows>["turnOf"],
  directory: Directory,
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>,
  recent: () => Promise<Snapshot>,
  address: () => string,
) {
  const { bots, checks, designs, lessons, local, projects, workflows } = stores;
  // Those whose agent starts now.
  const starting = new Set<string>();
  // When the merged pull requests of each project were last counted.
  const counted = new Map<string, number>();

  const turn = <T>(projectId: string, work: () => Promise<T>) =>
    alone("lessons " + projectId, work);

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

  const requestOf = (
    id: string,
    projectId: string,
    { id: botId, instructions, settings }: Bot,
  ): LaunchRequest => ({
    ...{ requestId: id, projectId, profile: "lesson-finder" },
    ...{ ...settings, bot: { id: botId, instructions }, instructions: "" },
  });

  // Starts the agent of one that waits. `Held` when it has to go on waiting for its place
  // or for its account.
  async function start(
    { id, state, weekly }: Lesson,
    project: DuckyProject,
    catalog: Catalog,
    bot: Bot,
    pulls: Merged[],
  ): Promise<Held | Answer> {
    const request = requestOf(id, project.id, bot);
    const approved: ApprovedLaunch = {
      ...request,
      prompt: launchPrompt(request, {
        ...{ agents: [], errors: {}, issues: [], prs: [], tasks: [] },
        projects: [project],
      }),
    };
    const place = {
      ...{ id, launcher: request, owner: id, sourceId: project.sourceId },
    };
    let held: Held | undefined;
    const planning: Planning = {
      ...{ learns: true, approvedBot: true },
      ...(weekly
        ? {
            planned: true,
            readyAt: state.kind === "waiting" ? state.queue?.since : undefined,
          }
        : { askedAt: now() }),
      gate() {
        if (weekly && !lessons.weekly().includes(project.id))
          return "It was turned off.";
        held = weekly && slots.held(catalog, place);
        if (held) return held.note;
        // Its key opens nothing before this. A tool can ask a second time.
        return lessons.change(id, ["waiting", "working"], {
          pulls,
          state: { kind: "working" },
        })
          ? undefined
          : "It was cancelled.";
      },
      fill(prompt) {
        const key = randomBytes(32).toString("base64url");
        checks.saveKey(id, hashOf(key));
        return fillLesson(prompt, address(), key);
      },
    };
    starting.add(id);
    try {
      // Two new worktrees at once can fail on the lock of the Git config.
      const answer = await alone("start " + project.sourceId, () =>
        launch(
          ...([services, projects, bots, workflows, designs] as const),
          ...([catalog, directory, projectSnapshot] as const),
          ...([approved, planning] as const),
        ),
      );
      return held ?? answer;
    } finally {
      starting.delete(id);
      // Nothing started, so it waits again.
      if (!projects.assignment(id)) lessons.change(id, ["working"], { state });
    }
  }

  // The pull request that has the accepted rules, unless it was closed without a merge.
  async function pullWith(launch: string, project: DuckyProject) {
    const branch = launchBranch(launch);
    const known = workflows.run(launch)?.pull;
    try {
      const items = known
        ? [known.number]
        : // The tool can add a number to the name.
          [
            branch,
            ...(await services.git.branchesOf(project.sourceId, branch)),
          ];
      const found = await Promise.all(
        services.readOutcomes(project.repository, items, "fresh").values(),
      );
      return found.flat().find((p) => p.state !== "CLOSED");
    } catch (error) {
      throw new Refusal(
        502,
        "Ducky could not check if a pull request has the accepted rules. " +
          explain("GitHub", error),
      );
    }
  }

  // Whether an agent goes on with the accepted rules.
  async function isWriting(launch: string, catalog: Catalog) {
    const { kind } = await turnOf(projects.assignment(launch), catalog);
    return (
      kind === "working" || workflows.run(launch)?.state.kind === "waiting"
    );
  }

  // Why another lesson would hide accepted rules that no pull request has yet.
  async function unwritten(
    { state }: Lesson,
    project: DuckyProject,
    catalog: Catalog,
  ) {
    if (state.kind !== "applied") return;
    if (await pullWith(state.launch, project)) return;
    return (await isWriting(state.launch, catalog))
      ? stillWritten.works
      : stillWritten.left;
  }

  async function learn(projectId: string): Promise<Answer> {
    const catalog = await directory();
    const project = findLinked(projects, catalog, projectId);
    if ("status" in project) return project;
    const [last] = lessons.of(projectId);
    if (last?.state.kind === "working" || (last && starting.has(last.id)))
      return refuse(409, "An agent already reads the reviews of this project.");
    if (last?.state.kind === "proposed")
      return refuse(409, "Decide about the proposals first, or close them.");
    const hides = last && (await unwritten(last, project, catalog));
    if (hides) return refuse(409, hides);
    const bot = learnerOf(bots.list(), project.sourceId);
    if (!bot) return refuse(409, noLearner);
    const pulls = await mergedSince(project).catch((error: unknown) => {
      throw new Refusal(
        502,
        "Ducky could not read the merged pull requests. " +
          explain("GitHub", error),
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
    lessons.add(value);
    const answer = await start(value, project, catalog, bot, pulls).catch(
      (error: unknown) => {
        if (!projects.assignment(value.id)) lessons.remove(value.id);
        throw error;
      },
    );
    if ("note" in answer) throw Error("Only one of the week waits");
    if (answer.status !== 200) lessons.remove(value.id);
    return answer.status === 200 ? ok() : answer;
  }

  // Follows the agent of one that works.
  async function follow({ id }: Lesson, catalog: Catalog) {
    if (starting.has(id)) return;
    const found = await turnOf(projects.assignment(id), catalog);
    const stop = (reason: string) =>
      // An answer that came meanwhile wins.
      lessons.change(id, ["working"], {
        state: { kind: "stopped", at: now(), reason },
      });
    if (found.kind === "none") stop("The start was interrupted.");
    else if (
      found.kind === "lost" &&
      (found.gone || !found.hidden || found.hidden.kind === "missing")
    )
      stop(found.reason);
    else if ((found.kind === "done" || found.kind === "unsure") && found.rested)
      stop("The agent ended without an answer that Ducky can read.");
  }

  // Starts one of the week once it has a place.
  async function advance(value: Lesson, catalog: Catalog) {
    const { id, projectId, state, weekly } = value;
    if (state.kind !== "waiting" || starting.has(id)) return;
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
      const answer = await start(value, project, catalog, bot, pulls);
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
      services.points.level() === "reserve" ? [] : lessons.weekly(),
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
      if (!starting.has(id))
        await turn(projectId, async () => {
          // It can have changed since the start of this check.
          const value = lessons.get(id);
          if (value?.state.kind === "working") await follow(value, catalog);
          else if (value?.state.kind === "waiting")
            await advance(value, catalog);
        });
  }

  const working = (id: string) => {
    const value = lessons.get(id);
    const project =
      value?.state.kind === "working" &&
      projects.list().find((p) => p.id === value.projectId);
    return project ? { value: value!, project } : undefined;
  };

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
      return (
        local
          .findings(run.id)
          // Without its text, it teaches nothing any more.
          .filter((f) => f.text !== undefined)
          .map((finding) => ({
            ...{ id: finding.id, pull: pull!, finding },
            result: fateIn(finding),
          }))
      );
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
          explain("GitHub", error),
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
        read: readWith(repository, account),
        // Only where there is one, so that the other projects read what they always did.
        ...(comments.some((c) => c.finding) && {
          inDucky:
            "A comment with a `text` here is from a review in Ducky. GitHub does not have it, so read it here.",
        }),
        pullRequests: value.pulls.flatMap(({ number }) => {
          const own = byPull.get(number);
          return own
            ? [
                {
                  number,
                  url: `https://github.com/${repository}/pull/${number}`,
                  comments: own.map(({ finding, id, result }) => ({
                    ...{ id, result, fixed: result === "fixed" },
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
          "Ducky could not compare this rule with the titles in Asana. Try again.",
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

  // Shows the proposals again after the agent that wrote them stopped.
  async function reopen(id: string): Promise<Answer> {
    const value = lessons.get(id);
    const project = projects.list().find((p) => p.id === value?.projectId);
    if (value?.state.kind !== "applied" || !project) return refuse(409, gone);
    const { at, launch, refused } = value.state;
    if (await isWriting(launch, await directory()))
      return refuse(409, "An agent still writes these rules.");
    const pull = await pullWith(launch, project);
    if (pull) return refuse(409, `#${pull.number} has these rules already.`);
    const { state } = lessons.get(id) ?? {};
    if (state?.kind !== "applied" || state.launch !== launch)
      return refuse(409, gone);
    lessons.change(
      id,
      ["applied"],
      { state: { kind: "proposed", at } },
      { refused, forget: undone(value) },
    );
    // Nobody can resume it beside the next one.
    workflows.dismiss(launch);
    return ok();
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
        if (!on && last?.weekly && !starting.has(last.id))
          if (last.state.kind === "waiting") lessons.remove(last.id);
        return ok();
      }
      case "decide":
        return decide(request);
      case "reopen":
        return reopen(request.id);
      case "close": {
        const value = lessons.get(request.id);
        if (!value) return refuse(404, gone);
        if (value.state.kind === "closed") return ok();
        const busy = "Its agent still works. Stop that agent first.";
        if (starting.has(value.id)) return refuse(409, busy);
        if (value.state.kind === "working") {
          const found = await turnOf(
            projects.assignment(value.id),
            await directory(),
          );
          // Without its tool, nobody can stop it, and this ends its key.
          if (found.kind === "working" && !found.unread)
            return refuse(409, busy);
        }
        const { refused } = decisionsOf(value);
        // Proposals that came meanwhile stay, because the owner did not see them.
        return lessons.change(
          value.id,
          [value.state.kind],
          { state: { kind: "closed", at: now() } },
          value.state.kind === "proposed" ? { refused } : {},
        )
          ? ok()
          : refuse(409, gone);
      }
    }
  }

  // What the launch of the agent that writes the accepted rules needs.
  function applying(
    id: string,
    launchId: string,
  ): Pick<Planning, "gate" | "lesson"> {
    const value = lessons.get(id);
    if (!value) return {};
    return {
      gate() {
        const known = lessons.get(id);
        const state = known?.state;
        // A tool can ask a second time.
        if (state?.kind === "applied" && state.launch === launchId) return;
        return (
          applyProblem(known ?? { rules: [], state: { kind: "working" } }) ??
          (JSON.stringify(known!.rules) === JSON.stringify(value.rules)
            ? undefined
            : "The rules changed. Refresh the page and check the prompt again.")
        );
      },
      lesson: {
        value,
        keep() {
          const refused = lessons
            .refusedOf(value.projectId)
            .filter((r) => value.rules.some((rule) => rule.id === r.id));
          lessons.change(
            id,
            ["proposed"],
            {
              state: {
                ...{ kind: "applied", at: now(), launch: launchId },
                refused,
              },
            },
            decisionsOf(value),
          );
          return () =>
            void lessons.change(
              id,
              ["applied"],
              { state: value.state },
              { refused, forget: undone(value) },
            );
        },
      },
    };
  }

  return {
    applying,
    describe,
    handle,
    receive,
    tick,
    find(key: string): string | undefined {
      const id = checks.ownerOf(hashOf(key));
      return id && working(id) ? id : undefined;
    },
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

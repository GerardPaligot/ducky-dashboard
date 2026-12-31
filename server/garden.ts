// The Gardener. It looks at the whole project and proposes a few cleanups, Ducky checks them,
// and the owner decides. Each accepted one has its own pull request.
import { randomUUID } from "node:crypto";
import { codeName, privateNames } from "../services/index.ts";
import {
  asCleanupLesson,
  finderMethod,
  gardenerOf,
  noGardener,
  stillCleaned,
  textOf,
} from "../shared/garden.ts";
import { applyProblem, leakIn, sameWords } from "../shared/lessons.ts";
import { pullAt } from "../shared/links.ts";
import {
  mostCleanups,
  type GardenAnswer,
  type GardenCleanup,
  type GardenLook,
  type GardenRequest,
} from "../shared/schema/garden.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { mostPlaces, type CleanupText } from "../shared/schema/rule-parts.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { hasCode, meetsOwnLists } from "../shared/tasks.ts";
import { defaultCommit } from "./compass-files.ts";
import { withoutAddresses } from "./leads.ts";
import { readOpenWork } from "./open-work.ts";
import {
  createProposals,
  now,
  readAfter,
  type Proposing,
} from "./proposals.ts";
import { createQueue } from "./proposals-queue.ts";
import { createWriting } from "./proposals-writing.ts";
import { Refusal } from "./refusal.ts";
import { ok, over, refuse, type Answer } from "./route.ts";
import { type Slots } from "./slots.ts";
import { type Merged } from "./sources/roles.ts";
import { explain } from "./sources/problems.ts";
import { type Stores } from "./storage/index.ts";
import { readTitles } from "./titles.ts";
import { rootAt, rootOfWork } from "./located.ts";

// How many merged pull requests and accepted cleanups one agent gets at most.
const most = 50;

const gone = "This cleanup is not there any more. Refresh the page.";

const noCode = "This needs a project with a code service.";

const toDecide = "Decide about the last cleanups first.";

const place = { file: "<path>", line: "Optional. A number." };

export const howToPropose = {
  send: 'JSON: {"cleanups":[…],"again":[…]}. `again` is optional.',
  cleanup: {
    kind: '"duplicate", "unused", "workaround", "disabled", "long", "twoWays", "comment" or "enforced"',
    title: "A few words.",
    wrong: "What is wrong, in one line.",
    what: "What the cleanup does, in a few short sentences.",
    gain: "What gets better, in one line.",
    risk: "What can break, in one line.",
    places: [place],
    rule: {
      how: '"structure", "type", "check", "test" or "text"',
      text: "The rule that prevents it from coming back, in one or two short sentences.",
      file: "The path where it goes, inside the repository.",
      why: 'Only for "text", and always there: why no check or test can do it, in one sentence.',
      replaces: {
        file: "Optional. The file of a text that goes away because of this rule.",
        text: "That text.",
      },
    },
  },
  enforced: {
    kind: '"enforced"',
    enforced: {
      how: '"structure", "type", "check" or "test"',
      name: "The name of what enforces the text already.",
      proof: "What it said when you broke the rule in a temporary copy.",
    },
    rest: "The other fields are the same, without `rule`. `places` has the text to remove.",
  },
  again: { id: "<id of a refused cleanup>", places: [place] },
  rules: [
    `There are ${mostCleanups} at most, with those of \`again\`. Without any, send {"cleanups":[]}.`,
    "Every kind has `rule`, except `enforced`.",
    "Each place is a file of `commit`, and is there once. Ducky counts them.",
    `A refused cleanup comes back only with at least twice as many places, or with ${mostPlaces}.`,
  ],
};

type Problem = { at: string; problem: string };

// Every text of a cleanup that the owner or the pull request shows, by its place.
const textsIn = ({ enforced, places, rule, ...own }: CleanupText) => ({
  ...{ title: own.title, wrong: own.wrong, what: own.what },
  ...{ gain: own.gain, risk: own.risk },
  ...Object.fromEntries(places.map((p, i) => [`places.${i}.file`, p.file])),
  "rule.text": rule?.text,
  "rule.file": rule?.file,
  "rule.why": rule?.why,
  "rule.replaces.file": rule?.replaces?.file,
  "rule.replaces.text": rule?.replaces?.text,
  "enforced.name": enforced?.name,
  "enforced.proof": enforced?.proof,
});

export function createGarden(
  deps: Proposing & { stores: Stores },
  slots: Slots,
  recent: () => Promise<Snapshot>,
) {
  const { directory, services, stores } = deps;
  const { compass, garden, projects, workflows } = stores;
  const { cleanups, looks } = garden;

  const engine = createProposals<GardenLook, { id: string }>(deps, {
    name: "garden",
    use: "cleanup-finder",
    store: { ...looks, refusedOf: () => [] },
    botOf: gardenerOf,
    fill: (prompt, address, key, { projectId }) => {
      const { principles } = compass.pathsOf(projectId);
      const ownLists = meetsOwnLists(projectOf(projectId));
      return (
        prompt + "\n" + finderMethod({ address, key, ownLists, principles })
      );
    },
    decided: () => ({ refused: [], forget: [] }),
    undone: () => [],
    // Nobody accepts a look. Each of its cleanups has its own pull request below.
    parts: () => [],
    problem: () => gone,
    written() {
      throw Error("A look writes nothing");
    },
    texts: {
      ...{ gone, ...stillCleaned, unchecked: gone, writing: gone },
      ...{ changed: gone, has: () => gone },
    },
  });
  const { turn, working } = engine;

  const writing = createWriting<GardenCleanup, { id: string }>(deps, {
    store: { ...cleanups, refusedOf: () => [] },
    decided: () => ({ refused: [], forget: [] }),
    undone: () => [],
    parts: (value) => [{ id: value.id, ...textOf(value) }],
    problem: (value) => (value ? applyProblem(asCleanupLesson(value)) : gone),
    written: (value) => ({ value: asCleanupLesson(value) }),
    texts: {
      ...{ gone, ...stillCleaned },
      unchecked: "Ducky could not check if a pull request has the cleanup.",
      writing: "An agent still does this cleanup.",
      changed:
        "The cleanup changed. Refresh the page and check the prompt again.",
      has: (pull) => `#${pull} has this cleanup already.`,
    },
  });

  const projectOf = (id?: string) => projects.list().find((p) => p.id === id);

  // Those of the last look that had an answer. No other look starts before the owner decided
  // about them and each accepted one has its pull request.
  const { latest } = cleanups;

  const isProposed = (projectId: string) =>
    latest(projectId).some((c) => c.state.kind === "proposed");

  // Why another look would hide an accepted cleanup that no pull request has yet.
  async function unwritten(
    project: DuckyProject,
    catalog: Awaited<ReturnType<typeof directory>>,
    read?: "fresh" | "paced",
  ) {
    for (const cleanup of latest(project.id)) {
      const reason = await writing.unwritten(cleanup, project, catalog, read);
      if (reason) return reason;
    }
  }

  // What was merged since the last look that had an answer, the latest first.
  async function mergedSince({
    id,
    repository,
  }: Pick<DuckyProject, "id" | "repository">): Promise<Merged[]> {
    const read = Date.parse(readAfter([], looks.of(id)));
    const found = await services.readMergedTimes(repository);
    return found.filter((p) => Date.parse(p.mergedAt) > read).slice(0, most);
  }

  // What a look reads, just before it starts.
  async function beginning(project: DuckyProject) {
    const commit = await defaultCommit(services, rootAt(projects, project));
    if (!commit) return;
    return {
      commit,
      from: looks.of(project.id).find((l) => l.read)?.commit,
      pulls: await mergedSince(project),
    };
  }

  const afterOf = (projectId: string) =>
    garden.starts().find((s) => s.projectId === projectId)?.after;

  const queue = createQueue({ ...deps, slots }, engine, {
    store: looks,
    isOn: (projectId) => afterOf(projectId) !== undefined,
    isAuto: (value) => !!value.auto,
    botOf: gardenerOf,
    missing: noGardener,
    mayStart: (projectId, last) =>
      !["waiting", "working", "stopped"].includes(last?.state.kind ?? "") &&
      !isProposed(projectId),
    // Since the last look began, whatever its end was. So one that failed does not start
    // again each hour. One that waited also read what was merged meanwhile.
    async isEnough({ id, repository }, last) {
      const since = last
        ? Math.max(
            ...[last.createdAt, ...last.pulls.map((p) => p.mergedAt)].map(
              Date.parse,
            ),
          )
        : 0;
      const found = await services.readMergedTimes(repository);
      return (
        found.filter((p) => Date.parse(p.mergedAt) > since).length >=
        (afterOf(id) ?? Infinity)
      );
    },
    // The last points of the hour are for work that somebody waits for. It is asked each
    // minute, so the usual pace of the reads is enough.
    holds: async (project, catalog) =>
      services.limits.level() === "reserve"
        ? `Few requests to ${codeName(project.repository)} are left this hour. It waits for the next ones.`
        : isProposed(project.id)
          ? toDecide
          : unwritten(project, catalog, "paced"),
    create(projectId) {
      const createdAt = now();
      return {
        ...{ id: randomUUID(), projectId, createdAt },
        ...{ auto: true as const, pulls: [] },
        state: { kind: "waiting", queue: { since: createdAt } },
      };
    },
    async begins(project) {
      const found = await beginning(project);
      if (!found) throw Error("Unknown default branch");
      return found;
    },
  });

  async function look(projectId: string): Promise<Answer> {
    const catalog = await directory();
    const found = engine.prepare(catalog, projectId);
    if ("status" in found) return found;
    const { bot, project } = found;
    if (!hasCode(project)) return refuse(409, noCode);
    const [last] = looks.of(projectId);
    if (last && (last.state.kind === "working" || engine.isStarting(last.id)))
      return refuse(409, "The Gardener already looks at this project.");
    if (isProposed(projectId)) return refuse(409, toDecide);
    const hides = await unwritten(project, catalog);
    if (hides) return refuse(409, hides);
    if (!bot) return refuse(409, noGardener);
    const begins = await beginning(project).catch((error: unknown) => {
      throw new Refusal(
        502,
        "Ducky could not read the merged pull requests. " +
          explain(codeName(project.repository), error),
      );
    });
    if (!begins)
      return refuse(409, "Ducky could not read the default branch. Try again.");
    // The click of the owner takes the place of the one that waits.
    if (last?.state.kind === "waiting") looks.remove(last.id);
    const value: GardenLook = {
      ...{ id: randomUUID(), projectId, createdAt: now(), pulls: [] },
      state: { kind: "waiting" },
    };
    return engine.begin(value, project, catalog, bot, begins);
  }

  const refusedIn = (projectId: string) =>
    cleanups
      .of(projectId)
      .filter((c) => c.state.kind === "closed" && c.refused);

  const acceptedIn = (projectId: string) =>
    cleanups
      .of(projectId)
      .filter((c) => c.state.kind === "applied")
      .slice(0, most)
      .map((c) => c.title);

  // The open work, with the project as the shared snapshot has it.
  async function workOf(projectId: string) {
    const data = await recent();
    const project = data.projects?.find((p) => p.id === projectId);
    return project && readOpenWork(services, project, data);
  }

  // What the agent reads before it proposes something.
  async function describe(id: string): Promise<Answer> {
    const found = working(id);
    if (!found) return over();
    const { project, value } = found;
    const { repository } = project;
    const openWork = await workOf(project.id);
    return ok(
      withoutAddresses({
        readAt: now(),
        repository,
        ...{ commit: value.commit, from: value.from },
        pullRequests: value.pulls.map(({ number }) => ({
          number,
          url: pullAt(repository, number),
        })),
        refused: refusedIn(project.id).map((c) => ({
          ...{ id: c.id, kind: c.kind, title: c.title, what: c.what },
          places: c.refused!.places,
        })),
        already: acceptedIn(project.id),
        openWork: openWork ?? "Ducky could not read it.",
        how: howToPropose,
      }),
    );
  }

  const titlesOf = (project: DuckyProject) =>
    readTitles(services, stores, recent, project);

  async function receive(id: string, answer: GardenAnswer): Promise<Answer> {
    const found = working(id);
    if (!found) return over();
    const { project, value } = found;
    const { again = [] } = answer;
    const named = [...answer.cleanups, ...again].flatMap((c) =>
      c.places.map((p) => p.file),
    );
    const [titles, files] = await Promise.all([
      titlesOf(project),
      services.git.filesAt(rootOfWork(projects, project, id), value.commit!, [
        ...new Set(named),
      ]),
    ]).catch(() => {
      throw new Refusal(
        502,
        "Ducky could not check these proposals. Send them again in a minute.",
      );
    });
    const known = new Set(files);
    const problems: Problem[] = [];
    const add = (at: string, problem: string) => problems.push({ at, problem });
    const checkPlaces = (at: string, places: CleanupText["places"]) => {
      const seen = new Set<string>();
      places.forEach(({ file, line }, i) => {
        const key = `${file}:${line ?? ""}`;
        if (!known.has(file))
          add(`${at}.${i}`, "This file is not in the commit of the look.");
        if (seen.has(key)) add(`${at}.${i}`, "This place is there twice.");
        seen.add(key);
      });
    };
    const refused = refusedIn(project.id);
    const already = acceptedIn(project.id);
    answer.cleanups.forEach((cleanup, i) => {
      const at = "cleanups." + i;
      for (const [field, words] of Object.entries(textsIn(cleanup))) {
        const leak = words && leakIn(words, titles);
        if (leak) add(`${at}.${field}`, `It has ${leak}. Leave that out.`);
      }
      checkPlaces(at + ".places", cleanup.places);
      const isSame = (title: string) => sameWords(title, cleanup.title);
      if (answer.cleanups.slice(0, i).some((c) => isSame(c.title)))
        add(at + ".title", "It is the same as an earlier one.");
      if (already.some(isSame))
        add(at + ".title", "The owner accepted this cleanup already.");
      const before = refused.find((c) => isSame(c.title));
      if (before)
        add(
          at + ".title",
          `The owner refused this cleanup. If it has twice as many places now, send them in \`again\` with the ID ${before.id}.`,
        );
    });
    const back = again.flatMap((more, i): GardenCleanup[] => {
      const at = "again." + i;
      const before = refused.find((c) => c.id === more.id);
      if (!before) {
        add(at + ".id", "No refused cleanup has this ID.");
        return [];
      }
      if (again.slice(0, i).some((a) => a.id === more.id))
        add(at + ".id", "This cleanup is there twice.");
      checkPlaces(at + ".places", more.places);
      for (const [j, { file }] of more.places.entries()) {
        const leak = leakIn(file, titles);
        if (leak)
          add(`${at}.places.${j}.file`, `It has ${leak}. Leave that out.`);
      }
      // An answer can hold no more.
      const needed = Math.min(2 * before.refused!.places, mostPlaces);
      if (more.places.length < needed)
        add(
          at + ".places",
          `It has ${more.places.length} places, and ${needed} are needed after the refusal.`,
        );
      return [
        {
          ...{ ...before, places: more.places, look: id, again: true },
          ...{ refused: undefined, state: { kind: "proposed", at: now() } },
        },
      ];
    });
    if (answer.cleanups.length + again.length > mostCleanups)
      add("again", `There are ${mostCleanups} cleanups at most, with these.`);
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
    const fresh = answer.cleanups.map((cleanup): GardenCleanup => ({
      ...{ ...cleanup, id: randomUUID(), projectId: project.id, look: id },
      ...{ createdAt: now(), state: { kind: "proposed", at: now() } },
    }));
    // The first one is on top on the page.
    const all = [...back, ...fresh.toReversed()];
    const took = garden.take(
      id,
      {
        read: readAfter(value.pulls, looks.of(project.id)),
        state: { kind: all.length ? "proposed" : "empty", at: now() },
      },
      all,
    );
    return took ? ok({ taken: true, cleanups: all.length }) : over();
  }

  async function change({
    id,
    rule,
    what,
  }: Extract<GardenRequest, { type: "change" }>): Promise<Answer> {
    const project = projectOf(cleanups.get(id)?.projectId);
    if (!project) return refuse(404, gone);
    const titles = await titlesOf(project).catch(() => {
      throw new Refusal(
        502,
        `Ducky could not compare this cleanup with the titles in ${privateNames(meetsOwnLists(project))}. Try again.`,
      );
    });
    const leak = leakIn(what, titles) ?? (rule && leakIn(rule, titles));
    if (leak)
      return refuse(
        400,
        `The cleanup has ${leak}. Everybody who can read the repository would see it, so leave it out.`,
      );
    const value = cleanups.get(id);
    if (!value) return refuse(404, gone);
    if (rule !== undefined && !value.rule)
      return refuse(400, "This cleanup has no rule to change.");
    return cleanups.change(id, ["proposed"], {
      what,
      rule: value.rule && { ...value.rule, text: rule ?? value.rule.text },
    })
      ? ok()
      : refuse(409, gone);
  }

  function decide({
    id,
    refused,
  }: Extract<GardenRequest, { type: "refuse" }>): Answer {
    const value = cleanups.get(id);
    if (!value) return refuse(404, gone);
    if (refused)
      return cleanups.change(id, ["proposed"], {
        refused: { at: now(), places: value.places.length },
        state: { kind: "closed", at: now() },
      })
        ? ok()
        : refuse(409, gone);
    if (!value.refused || value.state.kind !== "closed")
      return refuse(409, gone);
    // The agent of a newer look read that the owner refused it.
    if (looks.of(value.projectId)[0]?.id !== value.look)
      return refuse(
        409,
        "A newer look started, so this cleanup stays refused.",
      );
    cleanups.change(id, ["closed"], {
      refused: undefined,
      state: { kind: "proposed", at: now() },
    });
    return ok();
  }

  // Gives up an accepted cleanup that no pull request has.
  async function leave(id: string): Promise<Answer> {
    const value = cleanups.get(id);
    const project = projectOf(value?.projectId);
    if (value?.state.kind !== "applied" || !project) return refuse(409, gone);
    const { launch } = value.state;
    if (await writing.isWriting(launch, await directory()))
      return refuse(409, "An agent still does this cleanup.");
    const pull = await writing.pullWith(launch, project);
    if (pull) return refuse(409, `#${pull.number} has this cleanup already.`);
    const { state } = cleanups.get(id) ?? {};
    if (state?.kind !== "applied" || state.launch !== launch)
      return refuse(409, gone);
    cleanups.change(id, ["applied"], { state: { kind: "closed", at: now() } });
    // Nobody can resume it.
    workflows.dismiss(launch);
    return ok();
  }

  function start({
    after,
    projectId,
  }: Extract<GardenRequest, { type: "starts" }>): Answer {
    const project = projectOf(projectId);
    if (!project) return refuse(404, "This project is not in Ducky any more.");
    if (after !== null && !hasCode(project)) return refuse(409, noCode);
    garden.setStarts(projectId, after);
    queue.forget(projectId);
    const [last] = looks.of(projectId);
    if (after === null && last?.auto && !engine.isStarting(last.id))
      if (last.state.kind === "waiting") looks.remove(last.id);
    return ok();
  }

  async function handle(request: GardenRequest): Promise<Answer> {
    switch (request.type) {
      case "look":
        return turn(request.projectId, () => look(request.projectId));
      case "starts":
        return start(request);
      case "change":
        return change(request);
      case "refuse":
        return decide(request);
      case "close": {
        const kind = looks.get(request.id)?.state.kind;
        return kind === "proposed" || kind === "empty"
          ? refuse(409, "This look is over already. Refresh the page.")
          : engine.close(request.id);
      }
      case "reopen":
        return writing.reopen(request.id);
      case "leave":
        return leave(request.id);
    }
  }

  return {
    ...{ describe, handle, receive },
    applying: writing.applying,
    find: engine.find,
    tick: queue.tick,
    async view(projectId: string): Promise<Answer> {
      const work = await workOf(projectId);
      return work
        ? ok(work)
        : refuse(404, "Ducky cannot read this project now. Try again.");
    },
    shown(visible: Pick<DuckyProject, "id">[]): Snapshot["garden"] {
      const linked = new Set(visible.map((p) => p.id));
      return {
        looks: looks
          .list()
          .filter((l) => linked.has(l.projectId) && l.state.kind !== "closed"),
        cleanups: visible.flatMap(({ id }) => latest(id)),
        starts: garden.starts().filter((s) => linked.has(s.projectId)),
      };
    },
  };
}

export type GardenEngine = ReturnType<typeof createGarden>;

// The teams, and how a project follows one. What a change does in each project comes from the
// rules of the page.
import { z } from "zod";
import { changeLine } from "../../shared/allowed.ts";
import { choiceOf, letsChief } from "../../shared/blocked.ts";
import { botsOf } from "../../shared/bots.ts";
import { staysIn } from "../../shared/follow-differences.ts";
import { firstStart } from "../../shared/follow-start.ts";
import { joined, linkOf } from "../../shared/follow-sync.ts";
import { resourceId, text } from "../../shared/schema/basics.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  type NamedTeam,
  type TeamRef,
  type TeamRequest,
} from "../../shared/schema/team.ts";
import { answererNames } from "../../shared/state/blocked.ts";
import { whoMerges } from "../../shared/state/effects.ts";
import {
  originals,
  replacedBy,
  teamAt,
  teamsWithBots,
  whatStarts,
  type Places,
} from "../../shared/team.ts";
import { define, defineShared, type Action } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { startFacts } from "../start-facts.ts";
import { lookAgain, lookAt, lookFor, seenOf } from "../setup/again.ts";
import { asSeen, effectsIn, placeMark, teamOf } from "../setup/outcome.ts";
import { factsOf, outcomeNow, placesOf } from "../team.ts";
import { named } from "./common.ts";
import { madeDraft, wrong } from "./doing.ts";

const path = "/api/team";

const command = "team";

const listed = new Intl.ListFormat("en");

const teamNamed = (ducky: Context, wanted: string) =>
  named(ducky.team.teams(), wanted, "team");

// The team that this project follows.
function followedBy(ducky: Context, { name, sourceId }: DuckyProject) {
  const places = placesOf(ducky);
  const team = teamOf(places, sourceId);
  if (!team)
    throw wrong(
      `${name} follows no team. ducky team follow <team> gives it one.`,
    );
  return { ...team, link: linkOf(places, sourceId)!, places };
}

const ofPlaces = z.object({ places: z.array(resourceId) });

const marksOf = (places: Places, ids: string[]) =>
  ids.map((id) => placeMark(places, id));

const happened = lookAgain(ofPlaces, (ducky, { places }) =>
  marksOf(placesOf(ducky), places),
);

// What a request does to the projects, and how the same code finds later if it happened.
async function planned(
  ducky: Context,
  requestOf: (places: Places) => TeamRequest,
  // Other places that it changes.
  more: string[] = [],
) {
  const data = await startFacts(ducky).overview();
  const found = await outcomeNow(ducky, requestOf);
  const { after, before, projects, request, seen } = found;
  const ids = [...more, ...projects.map((p) => p.sourceId)];
  return {
    ...{ after, before, data },
    ...effectsIn(projects, data),
    request: asSeen(request, seen),
    seen: () =>
      seenOf({ places: ids }, marksOf(before, ids), marksOf(after, ids)),
  };
}

// Whether the team is there, for an action that makes one or takes one away.
const lookIf = (isThere: boolean) =>
  lookAt(z.object({ team: text }), ({ team }, of) =>
    team.teams().some((t) => t.id === of.team) === isThere ? "done" : "nothing",
  );

const add = defineShared({
  ...{ name: "team-add", command, needsCode: true, place: "ducky" },
  ...{ path, values: ["name"] },
  about:
    "Makes a team without bots. ducky team copy then gives it those of a project.",
  input: z.strictObject({ name: text }),
  async draft(ducky, _, { name }, id) {
    const team = { id: `team-${id("team")}` as const, name: name.trim() };
    const made = await outcomeNow(ducky, () => ({ type: "create", team }));
    return madeDraft(path, {
      request: asSeen(made.request, made.seen),
      title: `Makes the team ${team.name}.`,
      lines: ["It has no bots yet, and no project follows it."],
      seen: lookFor({ team: team.id }),
      ...{ target: "teams", done: `Made the team ${team.name}.` },
    });
  },
  happened: lookIf(true),
  result: ({ ids }): Record<string, string> =>
    ids.team ? { team: "team-" + ids.team } : {},
});

const rename = defineShared({
  ...{ name: "team-rename", command, needsCode: false, place: "ducky" },
  ...{ path, values: ["team", "name"] },
  about: "Gives a team another name.",
  input: z.strictObject({ team: text, name: text }),
  async draft(ducky, _, { name, team: wanted }) {
    const team = teamNamed(ducky, wanted);
    const made = await outcomeNow(ducky, () => ({
      ...{ type: "rename", team: team.id, name: name.trim() },
    }));
    const line = changeLine("Name", team.name, name.trim());
    return madeDraft(path, {
      request: asSeen(made.request, made.seen),
      ...{ title: `Renames the team ${team.name}.`, lines: [line] },
      ...{ target: "team " + team.id, done: line },
    });
  },
});

const remove = defineShared({
  ...{ name: "team-remove", command, needsCode: true, place: "ducky" },
  ...{ path, values: ["team"] },
  about: "Deletes a team that no project follows, with its bots.",
  input: z.strictObject({ team: text }),
  async draft(ducky, _, { team: wanted }) {
    const { id, name } = teamNamed(ducky, wanted);
    const made = await outcomeNow(ducky, () => ({ type: "remove", team: id }));
    const bots = botsOf(made.before.bots, id).map((b) => b.name);
    return madeDraft(path, {
      request: asSeen(made.request, made.seen),
      title: `Deletes the team ${name}.`,
      lines: ["No project follows it, so no project changes."],
      warnings: [
        bots.length
          ? `Its bots and its workflow go away: ${listed.format(bots)}.`
          : "Its workflow goes away.",
      ],
      seen: lookFor({ team: id }),
      ...{ target: "team " + id, done: `Deleted the team ${name}.` },
    });
  },
  happened: lookIf(false),
});

const promptsOf = (bots: Bot[]) => {
  const all = bots.flatMap(({ instructions, name }) =>
    instructions.trim()
      ? [{ name: `Instructions of ${name}`, text: instructions }]
      : [],
  );
  return all.length ? all : undefined;
};

const copy = define({
  ...{ name: "team-copy", command, needsCode: true },
  ...{ path, values: ["team"] },
  about:
    "Gives a team the bots and the workflow of this project. They replace those that the team has.",
  input: z.strictObject({ team: text }),
  async draft(ducky, { name: from, sourceId }, { team: wanted }, id) {
    const team = teamNamed(ducky, wanted);
    const to = team.id;
    const plan = await planned(
      ducky,
      (places) => {
        const known = replacedBy(sourceId, to, places);
        const bots = originals(sourceId, to, places).map((bot) => ({
          ...{ from: bot.id, id: known.get(bot.id) ?? id("bot " + bot.id) },
          ...{ name: bot.name, settings: bot.settings },
          instructions: bot.instructions,
        }));
        if (!bots.length) throw wrong(`${from} has no bot to copy.`);
        return {
          type: "all",
          edit: { on: "copy", request: { from: sourceId, to, bots } },
        };
      },
      [to],
    );
    const replaced = botsOf(plan.before.bots, to).map((b) => b.name);
    const bots = teamAt(to, plan.after).bots;
    const prompts = promptsOf(bots);
    return madeDraft(path, {
      request: plan.request,
      title: `Gives ${team.name} the bots and the workflow of ${from}.`,
      lines: [
        `Bots: ${listed.format(bots.map((b) => b.name))}`,
        ...plan.lines,
        ...(teamOf(plan.before, sourceId)?.id === to
          ? []
          : [`${from} does not follow ${team.name} before you choose it.`]),
      ],
      warnings: [
        ...(replaced.length
          ? [`These bots of the team are replaced: ${listed.format(replaced)}.`]
          : []),
        ...(prompts
          ? [
              "The team gets their instructions too, so read them: some can fit only this project.",
            ]
          : []),
        ...plan.warnings,
      ],
      prompts,
      seen: plan.seen(),
      target: "team " + to,
      done: `${team.name} has the bots of ${from}.`,
    });
  },
  happened,
});

// What the team then does in this project without a click.
function startsIn(
  ducky: Context,
  { sourceId }: DuckyProject,
  { after, data }: { after: Places; data: Snapshot },
) {
  const { bots, workflow } = teamAt(sourceId, after);
  const stays = staysIn(factsOf(ducky), sourceId);
  const merges = whoMerges([sourceId], after, data);
  return whatStarts(workflow, bots, stays, undefined, merges);
}

const follow = define({
  ...{ name: "team-follow", command, needsCode: true },
  ...{ path, values: ["team"] },
  about:
    "Gives this project the bots and the workflow of a team, and each later change of it. What the project has of its own since an earlier team stays.",
  input: z.strictObject({ team: text }),
  async draft(ducky, project, { team: wanted }) {
    const { name, sourceId } = project;
    const team: NamedTeam = teamNamed(ducky, wanted);
    if (!teamsWithBots(placesOf(ducky)).some((t) => t.id === team.id))
      throw wrong(
        `${team.name} has no bots yet. Add one with ducky bot add --team, or copy those of a project with ducky team copy.`,
      );
    const plan = await planned(ducky, (places) => ({
      ...{ type: "follow", team: team.id },
      projects: [firstStart(sourceId, team.id, places, true)],
    }));
    return madeDraft(path, {
      request: plan.request,
      title: `${name} follows ${team.name}.`,
      lines: [
        `Each later change of ${team.name} then changes ${name} too.`,
        ...plan.lines,
        startsIn(ducky, project, plan),
      ],
      warnings: plan.warnings,
      prompts: promptsOf(teamAt(sourceId, plan.after).bots),
      seen: plan.seen(),
      target: "follow " + sourceId,
      done: `${name} follows ${team.name}.`,
    });
  },
  happened,
});

const leave = define({
  ...{ name: "team-leave", command, needsCode: true },
  ...{ path, values: [] },
  about: "This project follows its team no more, and keeps what it has now.",
  input: z.strictObject({}),
  async draft(ducky, project) {
    const { name, sourceId } = project;
    const team = followedBy(ducky, project);
    const { answering } = team.places.workflows;
    const by = choiceOf(answering, team.id);
    const plan = await planned(ducky, () => ({ type: "stop", sourceId }), [
      sourceId,
    ]);
    return madeDraft(path, {
      request: plan.request,
      title: `${name} stops following ${team.name}.`,
      lines: [
        `It keeps the bots and the workflow that it has now. A change of ${team.name} does not change it any more.`,
      ],
      warnings:
        letsChief(by) && !choiceOf(answering, sourceId)
          ? [
              `You then answer its blocked agents. Only the team says ${answererNames[by]}.`,
            ]
          : [],
      seen: plan.seen(),
      target: "follow " + sourceId,
      done: `${name} does not follow ${team.name} any more.`,
    });
  },
  happened,
});

const update = defineShared({
  ...{ name: "team-update", command, needsCode: true, place: "ducky" },
  ...{ path, values: ["team"] },
  about:
    "Gives the projects that follow a team what they miss, such as a bot whose account works again.",
  input: z.strictObject({ team: text }),
  async draft(ducky, _, { team: wanted }) {
    const { id, name } = teamNamed(ducky, wanted);
    const plan = await planned(ducky, () => ({ type: "update", team: id }));
    return madeDraft(path, {
      request: plan.request,
      title: `Updates the projects that follow ${name}.`,
      ...{ lines: plan.lines, warnings: plan.warnings, seen: plan.seen() },
      ...{ target: "team " + id, done: `Updated the projects of ${name}.` },
    });
  },
  happened,
});

const ownWork = "workflow";

type Way = {
  as: "team" | "own" | "left";
  about: string;
  title(what: string, team: string): string;
  later(team: string): string;
};

const ways: Record<"take" | "own" | "skip", Way> = {
  take: {
    ...{ as: "team", about: "Follows a bot" },
    title: (what: string, team: string) => `Takes ${what} from ${team} again.`,
    later: (team: string) =>
      `A later change of it in ${team} then changes this project too.`,
  },
  own: {
    ...{ as: "own", about: "Keeps an own version of a bot" },
    title: (what: string) => `Keeps its own ${what}.`,
    later: (team: string) =>
      `Nothing changes now. A later change of it in ${team} does not change this project.`,
  },
  skip: {
    ...{ as: "left", about: "Goes without a bot" },
    title: (what: string, team: string) => `Goes without ${what} of ${team}.`,
    later: () => "The other projects keep it. ducky team take brings it back.",
  },
};

// A bot of the team. One that this project left out has no name there.
const botOf = (places: Places, team: TeamRef | string, wanted: string) =>
  named(botsOf(places.bots, team), wanted, "bot of the team");

const way = (word: keyof typeof ways) => {
  const { about, as, later, title } = ways[word];
  const takesWork = word !== "skip";
  return define({
    ...{ name: "team-" + word, command, needsCode: true },
    ...{ path, values: ["bot"] },
    about: `${about} of its team, in this project.${takesWork ? " The word workflow stands for the workflow." : ""}`,
    input: z.strictObject({ bot: text }),
    async draft(ducky, project, { bot: wanted }) {
      const { sourceId } = project;
      const team = followedBy(ducky, project);
      const bot =
        takesWork && wanted.toLowerCase() === ownWork
          ? undefined
          : botOf(team.places, team.id, wanted);
      const what = bot?.name ?? ownWork;
      const plan = await planned(
        ducky,
        () => ({ type: "set", sourceId, bot: bot?.id, as }),
        [sourceId],
      );
      return madeDraft(path, {
        request: plan.request,
        title: `${project.name}: ${title(what, team.name)}`,
        lines: [later(team.name), ...plan.lines],
        warnings: plan.warnings,
        seen: plan.seen(),
        target: "follow " + sourceId,
        done: `${project.name}: ${title(what, team.name)}`,
      });
    },
    happened,
  });
};

const more = define({
  ...{ name: "team-more", command, needsCode: true },
  ...{ path, values: ["bot", "text"] },
  about:
    'What only this project adds to the instructions of a bot of its team. "none" takes it away.',
  input: z.strictObject({ bot: text, text }),
  async draft(ducky, project, { bot: wanted, text: given }) {
    const { sourceId } = project;
    const team = followedBy(ducky, project);
    const bot = botOf(team.places, team.id, wanted);
    const link = team.link.bots.find((l) => l.from === bot.id);
    const take = `ducky team take ${JSON.stringify(bot.name)}`;
    if (link?.as === "own") {
      // The project can have given it another name.
      const own = botsOf(team.places.bots, sourceId).find(
        (b) => b.id === link.id,
      );
      const { name } = own ?? bot;
      throw wrong(
        `${name} is the own bot of ${project.name}, so it adds nothing to the one of ${team.name}. Change it with ducky bot change ${JSON.stringify(name)} instructions "<text>", or follow the team again with ${take}.`,
      );
    }
    if (link?.as === "left")
      throw wrong(
        `${project.name} goes without ${bot.name}. ${take} brings it back.`,
      );
    const added = given.trim().toLowerCase() === "none" ? "" : given;
    const plan = await planned(
      ducky,
      () => ({ type: "more", sourceId, bot: bot.id, more: added }),
      [sourceId],
    );
    const line = `More instructions: ${link?.more?.length ?? 0} → ${added.trim().length} characters`;
    return madeDraft(path, {
      request: plan.request,
      title: `Changes what ${project.name} adds to the instructions of ${bot.name}.`,
      lines: [line, `The instructions of ${team.name} stay before it.`],
      warnings: [
        "Its next agents in this project follow these instructions.",
        ...plan.warnings,
      ],
      prompts: [
        {
          name: `Instructions of ${bot.name} here`,
          text: joined(bot.instructions, added) || "none",
        },
      ],
      seen: plan.seen(),
      ...{ target: "follow " + sourceId, done: `${bot.name}: ${line}` },
    });
  },
  happened,
});

export const teamActions: Action[] = [
  ...[add, copy, rename, remove, follow, leave, update],
  ...[way("take"), way("own"), way("skip"), more],
];

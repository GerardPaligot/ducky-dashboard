import { isRename } from "../../shared/bot-names.ts";
import { placeOfEdit } from "../../shared/edits.ts";
import { wayOf } from "../../shared/follow.ts";
import { joined, linkOf } from "../../shared/follow-sync.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  isTeamId,
  type TeamEdit,
  type TeamEffect,
  type TeamRequest,
} from "../../shared/schema/team.ts";
import { teamNameOf, type Places } from "../../shared/team.ts";
import { mergesItself } from "../../shared/workflows-deciders.ts";
import { botsOfSteps } from "../../shared/workflows-runs.ts";
import { leftBehind } from "./chats.ts";
import { factsOf, folderName } from "../../shared/state/follow.ts";
import { ownerHours } from "../../shared/schema/later.ts";
import { reviewedOtherwise } from "../../shared/state/planned.ts";

// What the owner decides before a request is sent.
export type Question = {
  title: string;
  request: TeamRequest;
  // The name of the main button. Absent when it says how many projects change.
  action?: string;
  // What no list of changes says. With it, Ducky always asks.
  text?: string;
  // The same change, for only one project.
  here?: { request: TeamRequest; action: string; text: string };
  // The page showed what changes already, so it sends this at once.
  seen?: string;
  done?: () => void;
};

const verbs = { save: "Change", delete: "Delete" } as const;

// Everywhere that a change of this team arrives.
const projectsOf = (team: string) => `in all the projects of ${team}`;

function titleOf(edit: TeamEdit, team: string, { bots = [] }: Snapshot) {
  const where = projectsOf(team);
  if (edit.on === "copy") return `Replace the bots ${where}?`;
  if (edit.on === "reviewers")
    return `Change the number of reviewers ${where}?`;
  if (edit.on === "workflow") return `Change the workflow ${where}?`;
  const { request } = edit;
  if (request.type === "rename") return `Use the new names ${where}?`;
  const id = request.type === "save" ? request.bots[0].id : request.id;
  const known = bots.find((b) => b.id === id);
  return known || request.type === "delete"
    ? `${verbs[request.type]} ${known?.name} ${where}?`
    : `Add ${request.bots[0].name} to all the projects of ${team}?`;
}

type BotEdit = Extract<TeamEdit, { on: "bots" }>["request"];

// A bot with what only this project adds to its instructions.
export const withMore = (request: BotEdit, more?: string): BotEdit =>
  request.type === "save" && more !== undefined
    ? {
        ...request,
        bots: request.bots.map((bot) => ({
          ...bot,
          instructions: joined(bot.instructions, more),
        })),
      }
    : request;

// The question about a change of a form, unless no team has something to do with it. `more`
// is what the project adds to the instructions of this bot.
export function questionOf(
  edit: TeamEdit,
  data: Snapshot,
  more?: string,
): Question | undefined {
  const way = wayOf(edit, data, factsOf(data));
  if (way === "plain") return;
  const place = placeOfEdit(edit, data)!;
  const inTeam = isTeamId(place);
  const team = teamNameOf(data, inTeam ? place : linkOf(data, place)!.team);
  const title = titleOf(edit, team, data);
  if (way === "here") return { title, request: { type: "here", edit } };
  const question = { title, request: { type: "all", edit, more } } as const;
  // The new first names never go to one project alone.
  if (isRename(edit) || inTeam) return question;
  const left = edit.on === "bots" && edit.request.type === "delete";
  return {
    ...question,
    action: `In all the projects of ${team}`,
    here: {
      action: left ? "Leave it out here" : "Only here",
      text: left
        ? "The other projects keep this bot, and this one goes without it."
        : `The ${edit.on === "bots" ? "bot" : "workflow"} is then this project's own. A change of ${team} does not change it any more, until you choose Use ${team} again.`,
      request: {
        type: "here",
        edit:
          edit.on === "bots"
            ? { on: "bots", request: withMore(edit.request, more) }
            : edit,
        more,
      },
    },
  };
}

// The bots that a planned agent starts after itself, or before it for the design.
const laterBots = ({ request: { designer, workflow } }: Plan) => [
  designer?.bot?.id,
  ...(workflow ? botsOfSteps(workflow) : []),
];

// What still needs a bot that goes away.
function needsOf(id: string, data: Snapshot): string[] {
  const { chats = [], plans, roadmaps = [], splits = [], workflows } = data;
  return [
    ...(plans?.list ?? []).flatMap((p) =>
      p.request.bot?.id === id
        ? [`The planned agent of “${p.title}” keeps its settings.`]
        : laterBots(p).includes(id)
          ? [
              `The planned agent of “${p.title}” still starts it, with the settings that it has now.`,
            ]
          : [],
    ),
    ...roadmaps.flatMap(({ state, steps }) => {
      const waiting = steps
        .filter(
          (s) =>
            s.botId === id && ["waiting", "stopped"].includes(s.state.kind),
        )
        .map((s) => `“${s.title}”`);
      if (!waiting.length) return [];
      const names = new Intl.ListFormat("en").format(waiting);
      if (state.kind === "proposed")
        return `The plan that waits for your answer needs it for ${names}. Ask the Chief of Staff for another one.`;
      return state.kind === "running"
        ? `The approved plan starts it later for ${names}, with the settings that it has now.`
        : [];
    }),
    ...splits.flatMap(({ parts, state, title }) => {
      const waiting = parts
        .filter(
          (p) =>
            (p.botId === id || (p.design && p.designerId === id)) &&
            ["waiting", "stopped"].includes(p.state.kind),
        )
        .map((p) => `“${p.title}”`);
      if (!waiting.length || !["proposed", "running"].includes(state.kind))
        return [];
      const names = new Intl.ListFormat("en").format(waiting);
      return `The split of “${title}” starts it later for ${names}, with the settings that it has now.`;
    }),
    ...chats.filter((c) => c.botId === id).map((c) => leftBehind(c, "Its")),
    ...new Set(
      (workflows?.runs ?? [])
        .filter(
          (run) =>
            run.state.kind !== "ready" &&
            !run.dismissed &&
            (run.botId === id || run.bots?.includes(id)),
        )
        .map((run) => `The task “${run.title}” started with it and keeps it.`),
    ),
  ];
}

// What a request changes in one project, in short sentences.
export type Change = {
  text: string;
  what?: TeamEffect["workflow"];
  // The owner should look at it.
  warns?: true;
};

const howNames = {
  added: "is added",
  changed: "changes",
  removed: "goes away",
};

export function changesOf(effect: TeamEffect, data: Snapshot): Change[] {
  const { answers, answersYou, merges, mergesYou, resets } = effect;
  const { bots, held, sourceId, workflow } = effect;
  const known = linkOf(data, sourceId)?.bots ?? [];
  return [
    ...bots.flatMap(({ how, id, name, what }): Change[] => [
      { text: `${name} ${howNames[how]}.`, what },
      ...(how === "removed"
        ? needsOf(id, data).map((text) => ({ text, warns: true as const }))
        : []),
    ]),
    ...(workflow.length
      ? [{ text: "The workflow changes.", what: workflow }]
      : []),
    ...reviewedOtherwise(sourceId, effect.rules, data).map(({ title }) => ({
      text: `The planned agent of “${title}” keeps its reviewers, but uses the new conditions of when they review.`,
      warns: true as const,
    })),
    // One that the owner knows about already is on the page of the project.
    ...held
      .filter((h) => known.find((l) => l.id === h.id)?.held !== h.why)
      .map(({ id, why }) => ({
        text: `${why} Until then, ${
          data.bots?.some((b) => b.id === id && !b.deleted)
            ? "it keeps its last setup here"
            : "this project goes without it"
        }.`,
        warns: true as const,
      })),
    ...(merges
      ? [
          {
            text: "Ducky will merge here after the final check, because the Chief of Staff merges in this project.",
            warns: true as const,
          },
        ]
      : []),
    ...(answers
      ? [
          {
            text:
              answers === "later"
                ? `The Chief of Staff will answer the blocked agents here, when you did not answer for ${ownerHours} hours.`
                : "The Chief of Staff will answer the blocked agents here.",
            warns: true as const,
          },
        ]
      : []),
    ...(mergesYou
      ? [
          {
            text: "Who merges goes back to You here, because this team has no bot for the final check.",
            warns: true as const,
          },
        ]
      : []),
    ...(answersYou
      ? [
          {
            text: "You answer the blocked agents here after this.",
            warns: true as const,
          },
        ]
      : []),
    ...(resets
      ? [
          {
            text: "Who merges and who answers a blocked agent go back to You here, because this project had no bot.",
            warns: true as const,
          },
        ]
      : []),
  ];
}

// Who merges in these projects after a change, in one sentence.
export function whoMerges(
  sourceIds: string[],
  after: Places,
  data: Snapshot,
): string {
  const { bots, workflows } = after;
  const itself = sourceIds.filter((id) =>
    mergesItself(id, {
      bots,
      workflows: workflows && { ...workflows, runs: [] },
    }),
  );
  if (!itself.length) return "You merge.";
  const names = new Intl.ListFormat("en").format(
    itself.map((id) => folderName(data, id)),
  );
  return itself.length === sourceIds.length
    ? "Ducky merges after the final check."
    : `You merge, but in ${names} Ducky merges after the final check.`;
}

// The projects with the same changes together, because most have the same ones.
export const groupsOf = (projects: TeamEffect[], data: Snapshot) =>
  [
    ...Map.groupBy(
      projects.flatMap(({ sourceId, ...effect }) => {
        const changes = changesOf({ sourceId, ...effect }, data);
        return changes.length ? [{ sourceId, changes }] : [];
      }),
      ({ changes }) => JSON.stringify(changes),
    ).values(),
  ].map((same) => ({
    names: same.map((p) => folderName(data, p.sourceId)),
    changes: same[0].changes,
  }));

// What each project keeps, a sentence for each.
export const keptBy = (projects: TeamEffect[], data: Snapshot) =>
  projects.flatMap(({ keeps, sourceId }) => {
    const names = (as: "own" | "left") =>
      keeps
        .filter((k) => k.as === as)
        .map((k) => (k.name === "Workflow" ? "workflow" : k.name));
    const [own, left] = [names("own"), names("left")];
    const listed = new Intl.ListFormat("en");
    const place = folderName(data, sourceId);
    return [
      ...(own.length ? [`${place} keeps its own ${listed.format(own)}.`] : []),
      ...(left.length ? [`${place} goes without ${listed.format(left)}.`] : []),
    ];
  });

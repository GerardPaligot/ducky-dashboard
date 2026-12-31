import { isRename } from "../../shared/bot-names.ts";
import { placeOfEdit } from "../../shared/edits.ts";
import { joined, linkOf, wayOf } from "../../shared/follow.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  teamId,
  type TeamEdit,
  type TeamEffect,
  type TeamRequest,
} from "../../shared/schema/team.ts";
import { teamName } from "../../shared/team.ts";
import { leftBehind } from "./chats.ts";
import { factsOf, folderName } from "./follow.ts";
import { reviewedOtherwise } from "./planned.ts";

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

function titleOf(edit: TeamEdit, { bots = [] }: Snapshot) {
  if (edit.on === "copy") return `Replace ${teamName} in all projects?`;
  if (edit.on === "reviewers")
    return "Change the number of reviewers in all projects?";
  if (edit.on === "workflow") return "Change the workflow in all projects?";
  const { request } = edit;
  if (request.type === "rename") return "Use the new names in all projects?";
  const id = request.type === "save" ? request.bots[0].id : request.id;
  const known = bots.find((b) => b.id === id);
  return known || request.type === "delete"
    ? `${verbs[request.type]} ${known?.name} in all projects?`
    : `Add ${request.bots[0].name} to all projects?`;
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

// The question about a change of a form, unless My team has nothing to do with it. `more`
// is what the project adds to the instructions of this bot.
export function questionOf(
  edit: TeamEdit,
  data: Snapshot,
  more?: string,
): Question | undefined {
  const way = wayOf(edit, data, factsOf(data));
  if (way === "plain") return;
  const title = titleOf(edit, data);
  if (way === "here") return { title, request: { type: "here", edit } };
  const question = { title, request: { type: "all", edit, more } } as const;
  // The new first names never go to one project alone.
  if (isRename(edit) || placeOfEdit(edit, data) === teamId) return question;
  const left = edit.on === "bots" && edit.request.type === "delete";
  return {
    ...question,
    action: "In all projects",
    here: {
      action: left ? "Leave it out here" : "Only here",
      text: left
        ? "The other projects keep this bot, and this one goes without it."
        : `The ${edit.on === "bots" ? "bot" : "workflow"} is then this project's own. A change of ${teamName} does not change it any more, until you choose Use ${teamName} again.`,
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

// What still needs a bot that goes away.
function needsOf(id: string, data: Snapshot): string[] {
  const { chats = [], plans, roadmaps = [] } = data;
  return [
    ...(plans?.list ?? [])
      .filter((p) => p.request.bot?.id === id)
      .map((p) => `The planned agent of “${p.title}” keeps its settings.`),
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
    ...chats.filter((c) => c.botId === id).map((c) => leftBehind(c, "Its")),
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
  const { answers, bots, held, merges, resets, sourceId, workflow } = effect;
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
            text: "Its Chief of Staff will answer the blocked agents, because this project already chose that.",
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

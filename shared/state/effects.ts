// What a change of a team or of a bot does in each project, in short sentences. The page
// shows them before the click, and the command before its code.
import { linkOf } from "../follow-sync.ts";
import { type Bot } from "../schema/bots.ts";
import { type Chat } from "../schema/chats.ts";
import { ownerHours } from "../schema/later.ts";
import { type Plan } from "../schema/plans.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { isTeamId, type TeamEffect } from "../schema/team.ts";
import { orchestratorNames } from "../schema/tools.ts";
import { type Places } from "../team.ts";
import { botsAt, triggers, workflowOf } from "../workflows-bots.ts";
import { mergesItself } from "../workflows-deciders.ts";
import { botsOfSteps } from "../workflows-runs.ts";
import { folderName } from "./follow.ts";
import { reviewedOtherwise } from "./planned.ts";

// What becomes in its tool of a conversation that a teammate or a project gives up.
export function leftBehind(
  { orchestrator, state }: Chat,
  which: "The earlier" | "This" | "Its" = "The earlier",
) {
  const tool = orchestratorNames[orchestrator];
  if (state.kind === "gone")
    return `${which} conversation is not in ${tool} any more.`;
  return `${which} conversation stays in ${tool}${
    state.kind === "unconfirmed" ? ", if it started" : ""
  }. Ducky does not stop, archive or delete it.`;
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

function plannedNote(count: number) {
  if (!count) return "No planned agent uses it.";
  return count === 1
    ? "1 planned agent uses it and keeps its settings."
    : `${count} planned agents use it and keep their settings.`;
}

// What the owner reads before a bot is deleted. `lost` are the parts to look at.
export function deletionOf(bot: Bot, data: Snapshot) {
  const inTeam = isTeamId(bot.sourceId);
  const planned = (data.plans?.list ?? []).filter(
    (p) => p.request.bot?.id === bot.id,
  ).length;
  const workflow = workflowOf(data.workflows?.saved, bot.sourceId);
  return {
    note: inTeam
      ? undefined
      : plannedNote(planned) + " Its older agents keep its name.",
    lost: [
      ...(data.chats ?? [])
        .filter((c) => c.botId === bot.id)
        .map(
          (chat) =>
            `${leftBehind(chat, "Its")} It stays on the page of ${
              data.projects?.find((p) => p.id === chat.projectId)?.name
            } until you unlink it there.`,
        ),
      ...triggers
        .filter(({ id }) => botsAt(id, workflow, [bot]).length > 0)
        .map(({ id, title }) =>
          botsAt(id, workflow, data.bots).length > 1
            ? `The trigger “${title}” of the workflow keeps only its other bots.`
            : `The trigger “${title}” of the workflow becomes empty and starts nothing.`,
        ),
      ...(workflow.ci === bot.id && workflow.final
        ? [
            "When the final check of the workflow sends work back because CI failed, the bot that wrote the code gets it.",
          ]
        : []),
    ],
  };
}

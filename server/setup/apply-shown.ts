// What the owner reads before a setup file is applied.
import { answererOf } from "../../shared/blocked.ts";
import { plain } from "../../shared/bots.ts";
import { changeLine } from "../../shared/allowed.ts";
import { botDifferences } from "../../shared/follow-differences.ts";
import { changedBy } from "../../shared/harness.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { kindOf } from "../../shared/schema/kinds.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { reachOfTeam } from "../../shared/state/blocked.ts";
import { stable } from "../../shared/team.ts";
import { toolName } from "../../shared/tool-names.ts";
import { type Context } from "../context.ts";
import { factsOf } from "../team.ts";
import { botFields } from "./bot-fields.ts";
import { fileSettings, isForTeam, ready } from "./file.ts";
import { differenceText } from "./outcome.ts";
import { inTeam, none, type At, type Setting } from "./setting.ts";
import { botsAtPlace } from "./settings-work.ts";

export const valueNow = (setting: Setting, at: At) => ready(setting.read(at));

const rights = [
  ...["kind", "comments", "creates-issues"],
  ...["job.writes", "job.asks", "job.when", "job.per-day"],
];

// What a bot without any right has.
const noRight = (key: string) => (key === "job.asks" ? "on" : "off");

export function botLines(before: At, after: At, named: Set<string>) {
  const was = botsAtPlace(before);
  const all = botsAtPlace(after).map((bot) => ({
    bot,
    old: was.find((b) => b.id === bot.id),
  }));
  const read = (bot: Bot | undefined, at: At, key: string) => {
    const field = botFields.find((f) => f.key === key)!;
    return bot && (!field.of || field.of(bot))
      ? field.read(bot, at)
      : undefined;
  };
  const reviews = ["review.files", "review.lines", "review.use"];
  const lines = all.flatMap(({ bot, old }) => {
    const changes = [
      ...(old ? botDifferences(old, bot).map(differenceText) : []),
      ...reviews.flatMap((key) => {
        const [a, b] = [read(old, before, key), read(bot, after, key)];
        return b === undefined || stable(a) === stable(b) || (!old && !b.length)
          ? []
          : [
              changeLine(
                botFields.find((f) => f.key === key)!.name,
                a ?? none,
                b,
              ),
            ];
      }),
    ];
    if (!old)
      return [
        `New bot ${bot.name}: ${[kindOf(bot.kind).name, orchestratorNames[bot.settings.orchestrator], toolName(bot.settings), bot.settings.model ?? "Default model", ...changes].join("; ")}`,
      ];
    return changes.length ? [`${bot.name}: ${changes.join("; ")}`] : [];
  });
  const warnings = all.flatMap(({ bot, old }) =>
    botFields.flatMap((field) => {
      if (!rights.includes(field.key) || (!old && field.key === "kind"))
        return [];
      const is = read(bot, after, field.key);
      const had = read(old, before, field.key) ?? noRight(field.key);
      if (is === undefined || stable(is) === stable(had)) return [];
      const reason = field.asks?.(had, is);
      return reason ? [`${bot.name}: ${reason}`] : [];
    }),
  );
  const texts = all.flatMap(({ bot, old }) => [
    ...(bot.instructions && bot.instructions !== old?.instructions
      ? [{ name: `Instructions of ${bot.name}`, text: bot.instructions }]
      : []),
    ...(bot.format && bot.format !== old?.format
      ? [{ name: `Format of the design of ${bot.name}`, text: bot.format }]
      : []),
  ]);
  const stay = was.filter((b) => !named.has(plain(b.name)));
  return {
    lines: [
      ...lines,
      ...(stay.length
        ? [
            `Not in the file, so they stay: ${stay.map((b) => b.name).join(", ")}.`,
          ]
        : []),
      ...(texts.length
        ? [
            `New texts: ${texts.map((t) => t.name).join(", ")}. --prompts shows them.`,
          ]
        : []),
    ],
    warnings,
    prompts: texts.length ? texts : undefined,
  };
}

export function settingLines(before: At, after: At) {
  const changed = fileSettings()
    .filter((s) => !inTeam(after) || isForTeam(s))
    .map((s) => ({
      setting: s,
      was: valueNow(s, before),
      is: valueNow(s, after),
    }))
    .filter(({ is, was }) => stable(is) !== stable(was));
  return {
    lines: changed.map(({ is, setting, was }) =>
      changeLine(setting.name, was, is),
    ),
    warnings: changed.flatMap(({ is, setting, was }) => {
      const reason = setting.asks?.(after, was, is);
      return reason ? [`${setting.name}: ${reason}`] : [];
    }),
  };
}

// What the projects of a team get beside its bots and its workflow.
export function reachLines(
  ducky: Context,
  before: At,
  after: At,
  data: Snapshot,
) {
  const { sourceId } = after;
  const by = answererOf({ ...after.places.workflows }, sourceId);
  const was = answererOf({ ...before.places.workflows }, sourceId);
  const { nameOf } = factsOf(ducky);
  const own = after.places.harnesses.find((h) => h.place === sourceId);
  const starts = changedBy(
    [...ducky.projects.enabled()],
    before.places,
    sourceId,
    own?.harness ?? null,
  );
  return [
    ...(by !== was && by !== "you"
      ? [
          `The Chief of Staff then answers in: ${reachOfTeam({ ...data, ...after.places, workflows: { ...after.places.workflows, answering: before.places.workflows.answering } }, sourceId, by).changed.join(", ") || "no project for now"}`,
        ]
      : []),
    ...(starts.length
      ? [
          `The next agents start with other instructions in: ${starts.map(nameOf).join(", ")}`,
        ]
      : []),
  ];
}

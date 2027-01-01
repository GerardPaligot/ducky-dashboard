import { existsSync } from "node:fs";
import { type DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { kindFor, kindOf } from "../../shared/schema/kinds.ts";
import {
  canPost,
  profiles,
  type ProfileId,
} from "../../shared/schema/profiles.ts";
import { firstWorkflow } from "../../shared/workflows-bots.ts";
import { copyDatabase } from "./backups.ts";
import { raiseFormat, withKinds } from "./format.ts";
import { transaction } from "./transaction.ts";

// The first name that Ducky gave to a bot of each job.
const firstNames: Partial<Record<ProfileId, string>> = {
  auto: "Implementer",
  "perf-improver": "Performance improver",
  architect: "Designer",
  challenger: "Challenger",
  reviewer: "Reviewer",
  "perf-reviewer": "Performance reviewer",
  simplifier: "Simplifier",
  "architecture-reviewer": "Architecture reviewer",
  tester: "Tester",
  investigator: "Investigator",
  "ci-fixer": "CI fixer",
  "review-fixer": "Feedback fixer",
  "conflict-fixer": "Conflict fixer",
  "project-chat": "Teammate",
  "project-lead": "Chief of Staff",
  custom: "Helper",
};

const text = z.string();

const oldBot = z.looseObject({
  id: text,
  sourceId: text,
  name: text,
  job: z.enum(profiles.map((p) => p.id)),
  deleted: z.boolean().optional(),
});

type OldBot = z.infer<typeof oldBot>;

// The job of a bot of the owner has the same name, and is an object.
const isOld = (record: object) =>
  "job" in record && typeof record.job === "string";

const kindedBot = ({ job, ...bot }: OldBot) => ({ ...bot, kind: kindFor(job) });

// An older record has only one reviewer.
const oldWorkflow = z.looseObject({
  sourceId: text,
  review: z.union([text, z.array(text)]).optional(),
  ...{ fix: text.optional(), final: text.optional() },
  conflicts: text.optional(),
});

const plain = (name: string) => name.trim().normalize().toLowerCase();

// Bots had one job each, and now have a kind that does several. This gives each one its
// kind, once, and changes nothing that already started or that the owner approved.
export function giveKinds(db: DatabaseSync, path: string) {
  const rowsOf = (table: string, key: string) =>
    db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(table)
      ? db
          .prepare(`SELECT ${key} AS id, record FROM ${table} ORDER BY rowid`)
          .all()
          .map((row) => ({
            id: text.parse(row.id),
            record: z.looseObject({}).parse(JSON.parse(text.parse(row.record))),
          }))
      : [];
  const old = rowsOf("bots", "id")
    .filter(({ record }) => isOld(record))
    .map(({ record }) => oldBot.parse(record));
  if (!old.length) return;
  const copy = path + ".before-kinds";
  if (path !== ":memory:" && !existsSync(copy)) copyDatabase(db, copy);
  const live = old.filter((b) => !b.deleted);
  const names = new Map(live.map((b) => [b.id, b.name]));
  for (const { id, job, name, sourceId } of live) {
    const first = kindOf(kindFor(job)).name;
    const taken = live.some(
      (b) =>
        b.id !== id &&
        b.sourceId === sourceId &&
        plain(names.get(b.id)!) === plain(first),
    );
    if (name === firstNames[job] && !taken) names.set(id, first);
  }
  const isAlike = ({ deleted, id, job, sourceId }: OldBot) =>
    !deleted &&
    live.some(
      (b) =>
        b.id !== id &&
        b.sourceId === sourceId &&
        kindFor(b.job) === kindFor(job),
    );
  // The owner looks at a bot that shares its kind now, or that followed instructions.
  const questionsOf = (bot: OldBot) => ({
    ...((isAlike(bot) || (!bot.deleted && bot.job === "custom")) && {
      was: bot.job,
    }),
    ...(isAlike(bot) && { alike: true }),
  });
  // Until now, the job told which bot gets a failed CI back from the final check.
  const healerOf = (sourceId: string) =>
    live.find((b) => b.sourceId === sourceId && b.job === "ci-fixer")?.id;
  const jobOf = (id?: string) => old.find((b) => b.id === id)?.job;
  transaction(db, () => {
    const save = (table: string, key: string, id: string, record: unknown) =>
      db
        .prepare(`UPDATE ${table} SET record=? WHERE ${key}=?`)
        .run(JSON.stringify(record), id);
    for (const bot of old)
      save("bots", "id", bot.id, {
        ...kindedBot(bot),
        name: names.get(bot.id) ?? bot.name,
        ...questionsOf(bot),
      });
    // A design keeps a copy of its bots, to say if one changed since.
    for (const { id, record } of rowsOf("designs", "id")) {
      const bots = z.array(z.looseObject({})).parse(record.bots ?? []);
      if (bots.some(isOld))
        save("designs", "id", id, {
          ...record,
          bots: bots.map((b) => (isOld(b) ? kindedBot(oldBot.parse(b)) : b)),
        });
    }
    const workflows = rowsOf("workflows", "sourceId");
    for (const { id, record } of workflows) {
      const { review, fix, final, conflicts, ...rest } =
        oldWorkflow.parse(record);
      // One whose job did not fit any more started nothing, and its kind could fit.
      const fits = (bot: string | undefined, job: ProfileId) =>
        [undefined, job].includes(jobOf(bot)) ? bot : undefined;
      const reviewers = [review ?? []].flat().filter((bot) => {
        const job = jobOf(bot);
        return !job || canPost(job);
      });
      save("workflows", "sourceId", id, {
        ...rest,
        ...(reviewers.length && { review: reviewers }),
        fix: fits(fix, "review-fixer"),
        final: fits(final, "project-lead"),
        conflicts: fits(conflicts, "conflict-fixer"),
        ci: healerOf(rest.sourceId),
      });
    }
    // A release from before the workflows left no table.
    db.exec(
      "CREATE TABLE IF NOT EXISTS workflows (sourceId TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT",
    );
    // Its bot keeps this work also where nobody saved a workflow yet.
    for (const sourceId of new Set(live.map((b) => b.sourceId))) {
      const ci = healerOf(sourceId);
      if (ci && !workflows.some((w) => w.id === sourceId))
        db.prepare("INSERT INTO workflows VALUES (?,?)").run(
          sourceId,
          JSON.stringify({ ...firstWorkflow(sourceId), ci }),
        );
    }
    raiseFormat(db, withKinds);
  });
}

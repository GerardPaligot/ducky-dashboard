import { z } from "zod";
import { text } from "../../shared/schema/basics.ts";
import { outcome, shownAction } from "../../shared/schema/confirmations.ts";
import { stable } from "../../shared/team.ts";
import { openDatabase, type At } from "./database.ts";
import { createRows } from "./parsed.ts";

// How long the owner can use a code, and how long its result stays after that.
export const codeTime = 15 * 60_000;
const keptTime = 24 * 3_600_000;

const record = z.object({
  code: text,
  action: text,
  projectId: text,
  // What it changes, such as "pull <url>".
  target: text,
  state: z.enum(["shown", "taken", "done", "refused", "unknown"]),
  givenAt: text,
  takenAt: text.optional(),
  endedAt: text.optional(),
  input: z.record(z.string(), z.unknown()),
  // The random IDs of its request, so that the same one is made again.
  ids: z.record(z.string(), text),
  path: text,
  // Only until it ends, because it can have a prompt.
  request: z.unknown().optional(),
  // What goes before it, such as the text of an idea.
  first: z.object({ path: text, request: z.unknown() }).optional(),
  shown: shownAction,
  seen: z.record(z.string(), text),
  // What Ducky says once it is done.
  done: text,
  // What the route said when nobody knew if it worked.
  said: text.optional(),
  outcome: outcome.optional(),
});

export type Confirmation = z.infer<typeof record>;

const time = (now: number) => new Date(now).toISOString();

// What an action has no use for once it is over.
const short = ({
  request: _,
  first: _first,
  shown: { prompts: _prompts, ...shown },
  ...rest
}: Confirmation): Confirmation => ({ ...rest, shown });

// The codes of the command, and what each one did. In a table of its own, because an older
// release ignores it.
export function openConfirmations(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS confirmations (
      code TEXT PRIMARY KEY, action TEXT NOT NULL, projectId TEXT NOT NULL,
      target TEXT NOT NULL, state TEXT NOT NULL, givenAt TEXT NOT NULL,
      takenAt TEXT, endedAt TEXT, record TEXT NOT NULL
    ) STRICT;
  `);
  const all = db.kept(
    `SELECT code AS id, json_patch(record, json_object(
        'code', code, 'action', action, 'projectId', projectId, 'target', target,
        'state', state, 'givenAt', givenAt, 'takenAt', takenAt, 'endedAt', endedAt
      )) AS record FROM confirmations ORDER BY givenAt, rowid`,
    createRows(record),
  );
  const get = (code: string) => all().find((c) => c.code === code);

  function save(value: Confirmation) {
    const { code, action, projectId, target, state, givenAt, ...rest } = value;
    const { takenAt, endedAt, ...more } = rest;
    db.prepare(
      `INSERT INTO confirmations VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT DO UPDATE SET state=excluded.state, takenAt=excluded.takenAt,
          endedAt=excluded.endedAt, record=excluded.record`,
    ).run(
      ...([code, action, projectId, target, state, givenAt] as const),
      ...([takenAt ?? null, endedAt ?? null, JSON.stringify(more)] as const),
    );
  }

  return {
    add: save,
    get,
    // False when another confirmation has it already.
    take: (code: string, now = Date.now()) =>
      db
        .prepare(
          "UPDATE confirmations SET state='taken', takenAt=? WHERE code=? AND state='shown'",
        )
        .run(time(now), code).changes === 1,
    // Also once more, for one whose end nobody knew.
    end(
      code: string,
      end: Required<Pick<Confirmation, "outcome">> &
        Pick<Confirmation, "said"> & { state: "done" | "refused" | "unknown" },
      now = Date.now(),
    ) {
      const known = get(code);
      if (known) save(short({ ...known, ...end, endedAt: time(now) }));
    },
    // The last time that the owner confirmed the same, while its code would still count.
    recent: (
      {
        action,
        input,
        projectId,
      }: Pick<Confirmation, "action" | "input" | "projectId">,
      now = Date.now(),
    ) =>
      all().findLast(
        (c) =>
          c.action === action &&
          c.projectId === projectId &&
          !!c.takenAt &&
          now - Date.parse(c.takenAt) < codeTime &&
          stable(c.input) === stable(input),
      ),
    // Whether another code changed the same thing since.
    takenSince: (target: string, since: string) =>
      all().some(
        (c) => c.target === target && !!c.takenAt && c.takenAt > since,
      ),
    // A prompt stays only until its code ends.
    clean(now = Date.now()) {
      for (const one of all()) {
        const over = Date.parse(one.endedAt ?? one.givenAt);
        const ends = one.endedAt ? over : over + codeTime;
        if (now < ends) continue;
        if (now - ends >= keptTime)
          db.prepare("DELETE FROM confirmations WHERE code=?").run(one.code);
        else if (one.request !== undefined || one.first || one.shown.prompts)
          save(short(one));
      }
    },
    close: () => db.close(),
  };
}

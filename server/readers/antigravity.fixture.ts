import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { folder } from "../../testing/folder.ts";

// Invented conversations in the format of Antigravity. Every text has the word `secret`.

type Field = [field: number, value: number | string | Buffer | Field[]];

function varint(value: number) {
  const bytes: number[] = [];
  let left = BigInt(value);
  do {
    const more = left > 0x7fn ? 0x80 : 0;
    bytes.push(Number(left & 0x7fn) | more);
    left >>= 7n;
  } while (left);
  return Buffer.from(bytes);
}

export function message(fields: Field[]): Buffer {
  return Buffer.concat(
    fields.flatMap(([field, value]) => {
      if (typeof value === "number")
        return value ? [varint(field * 8), varint(value)] : [];
      const bytes = Array.isArray(value) ? message(value) : Buffer.from(value);
      return [varint(field * 8 + 2), varint(bytes.length), bytes];
    }),
  );
}

export interface Request {
  id: string;
  model?: number;
  input?: number;
  thinking?: number;
  answer?: number;
  // The total of the two before, when it does not agree with them.
  output?: number;
  read?: number;
  written?: number;
}

export const usage = ({ id, ...own }: Request): Field[] => {
  const { answer = 0, input = 0, model = 7, thinking = 0 } = own;
  const { output = thinking + answer, read = 0, written = 0 } = own;
  const numbers = [model, input, output, written, read];
  return [
    ...numbers.map((value, i): Field => [i + 1, value]),
    ...([
      [9, thinking],
      [10, answer],
      [11, id],
    ] as Field[]),
  ];
};

export interface Step {
  type?: number;
  status?: number;
  at?: number;
  request?: Request;
  // In place of what the step has.
  metadata?: Buffer;
}

export const start = Date.UTC(2026, 11, 20, 10);

const metadata = ({ at = start, request }: Step) =>
  message([
    [
      1,
      [
        [1, Math.floor(at / 1000)],
        [2, (at % 1000) * 1_000_000],
      ],
    ],
    [3, "secret"],
    ...(request ? ([[9, usage(request)]] as Field[]) : []),
  ]);

export type Conversation = ReturnType<typeof conversation>;

export function conversation(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS steps (idx INTEGER PRIMARY KEY, step_type INTEGER,
      status INTEGER, metadata BLOB, step_payload BLOB);
    CREATE TABLE IF NOT EXISTS gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
    CREATE TABLE IF NOT EXISTS parent_references (idx INTEGER PRIMARY KEY, data BLOB);
  `);
  const it = {
    ...{ db, path },
    // Replaces what has this number.
    step(idx: number, { status = 3, type = 15, ...step }: Step = {}) {
      db.prepare("INSERT OR REPLACE INTO steps VALUES (?,?,?,?,?)").run(
        ...[idx, type, status],
        ...[step.metadata ?? metadata({ ...step }), Buffer.from("secret")],
      );
      return it;
    },
    // The other copy of the numbers, with the names of the model.
    row(
      idx: number,
      attempts: Request[],
      { internal = "gemini-4-neon", shown = "Gemini Neon (High)" } = {},
    ) {
      const sum = (key: "answer" | "input" | "read" | "thinking" | "written") =>
        attempts.reduce((all, a) => all + (a[key] ?? 0), 0);
      const total = {
        ...{ ...attempts[0], input: sum("input"), read: sum("read") },
        ...{ thinking: sum("thinking"), answer: sum("answer") },
        ...{ written: sum("written"), output: undefined },
      };
      const data = message([
        [
          1,
          [
            [2, "secret"],
            [4, usage(total)],
            ...attempts.map((a): Field => [17, [[2, usage(a)]]]),
            ...(internal ? ([[19, internal]] as Field[]) : []),
            ...(shown ? ([[21, shown]] as Field[]) : []),
          ],
        ],
      ]);
      db.prepare("INSERT OR REPLACE INTO gen_metadata VALUES (?,?)").run(
        ...[idx, data],
      );
      return it;
    },
    // A request that Antigravity wrote whole.
    ask(idx: number, request: Request, step: Step = {}) {
      return it.step(idx, { ...step, request }).row(idx, [request]);
    },
    copiedUntil(step: number) {
      db.prepare("INSERT OR REPLACE INTO parent_references VALUES (0,?)").run(
        message([
          [1, "secret"],
          [2, step],
        ]),
      );
      return it;
    },
    close: () => db.close(),
  };
  return it;
}

type Summary = {
  id: string;
  parent?: string;
  spawner?: string;
  battle?: string;
};

export function antigravityHome(home = folder("antigravity")) {
  const root = join(home, ".gemini/antigravity-cli");
  return {
    ...{ home, root, folder: join(home, ".gemini") },
    path: (id: string) => join(root, "conversations", id + ".db"),
    // Writes a conversation, and closes it.
    write(id: string, fill: (c: Conversation) => void) {
      const c = conversation(join(root, "conversations", id + ".db"));
      try {
        fill(c);
      } finally {
        c.close();
      }
    },
    summaries(...rows: Summary[]) {
      const db = new DatabaseSync(join(root, "conversation_summaries.db"));
      db.exec(`CREATE TABLE IF NOT EXISTS conversation_summaries (
        conversation_id TEXT, title TEXT, parent_conversation_id TEXT,
        spawner_conversation_id TEXT, battle_id TEXT)`);
      for (const { battle = "", id, parent = "", spawner = "" } of rows)
        db.prepare("INSERT INTO conversation_summaries VALUES (?,?,?,?,?)").run(
          ...[id, "secret", parent, spawner, battle],
        );
      return db;
    },
    log(name: string, version: string, at: number) {
      const path = join(root, "log", name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(
        path,
        `secret\nLanguage server version: ${version}\nsecret`,
      );
      utimesSync(path, at, at);
    },
  };
}

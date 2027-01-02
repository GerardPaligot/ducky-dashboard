// What still needs the code of this folder, for the line that the installed service logs when
// it starts. See `README.md`.
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { linked } from "../server/storage/release.ts";
import { asCommand, oldAddress } from "./prompts.ts";
import { changed, textColumns } from "./return.ts";

const day = 24 * 60 * 60_000;

// Nothing starts from one of these again.
const over = ["done", "refused", "over"];
const isOver = (text: string) => {
  try {
    const record = JSON.parse(text) as
      { dismissed?: unknown; state?: { kind?: string } } | undefined;
    return !!record?.dismissed || over.includes(record?.state?.kind ?? "");
  } catch {
    return false;
  }
};

// The records that can still start an agent with a prompt that has `curl`.
export function countPrompts(dbPath: string) {
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  let count = 0;
  try {
    for (const { column, table } of textColumns(db))
      for (const { text } of db
        .prepare(
          `SELECT ${column} AS text FROM ${table} WHERE instr(${column}, ?)`,
        )
        .iterate(oldAddress)) {
        let isOld = false;
        changed(String(text), (prompt) => {
          isOld ||= asCommand(prompt) !== prompt;
          return prompt;
        });
        if (isOld && !isOver(String(text))) count++;
      }
  } finally {
    db.close();
  }
  return count;
}

// The files of the keys that agents got before this time, also those of another computer.
function countKeys(folder: string, before: number) {
  if (!existsSync(folder)) return 0;
  return readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(
    (name) =>
      name.endsWith(".header") && statSync(join(folder, name)).mtimeMs < before,
  ).length;
}

export function whatIsLeft({
  dbPath,
  door,
  folder = dirname(dbPath),
  now = Date.now(),
}: {
  dbPath: string;
  // One of the sockets. Their folder is as old as the first start with a dashboard.
  door: string;
  folder?: string;
  now?: number;
}) {
  const since = statSync(dirname(door)).birthtimeMs;
  const previous = linked(folder, "previous");
  const isOld =
    !!previous &&
    !existsSync(
      join(folder, "releases", previous, "dist/command/dashboard.mjs"),
    );
  return [
    `days since the update: ${Math.floor((now - since) / day)}`,
    `keys of agents from before: ${countKeys(dbPath.replace(/(\.sqlite)?$/, "-keys"), since)}`,
    `saved prompts with curl: ${countPrompts(dbPath)}`,
    `previous versions from before: ${isOld ? 1 : 0}`,
  ].join(", ");
}

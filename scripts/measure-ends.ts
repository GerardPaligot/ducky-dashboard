// How late an agent tool says that an agent finished, and how long Ducky then takes to start
// the next one. It only reads: it starts, stops and messages no agent, and prints no title,
// name, path or ID.
//
//   node --import tsx scripts/measure-ends.ts [--minutes 20]
//   node --import tsx scripts/measure-ends.ts --gaps <database>
import { open, stat } from "node:fs/promises";
import { homedir, loadavg, platform } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { diskHere } from "../server/computers/disk.ts";
import { type Orchestrator } from "../server/orchestrators/index.ts";
import { openRecords } from "../server/records.ts";
import { createOrca, orca } from "../services/orca/server.ts";
import { createPaseo } from "../services/paseo/server.ts";
import { assignment, type Assignment } from "../shared/schema/launch.ts";

const flag = (name: string) => {
  const found = process.argv.indexOf(name);
  return found < 0 ? undefined : process.argv[found + 1];
};

const tools: Orchestrator[] = [
  createOrca(
    orca,
    process.env.ORCA_USER_DATA_PATH ||
      (platform() === "darwin" ? undefined : join(homedir(), ".config/orca")),
  ),
  createPaseo(),
];

// The end of a long file is enough, because the last answer is near it.
const tail = 8 * 1024 * 1024;

async function linesOf(path: string) {
  const { size } = await stat(path);
  const file = await open(path, "r");
  try {
    const from = Math.max(0, size - tail);
    const bytes = Buffer.alloc(size - from);
    await file.read(bytes, 0, bytes.length, from);
    return bytes.toString("utf8").split("\n");
  } finally {
    await file.close();
  }
}

type Line = { type?: string; timestamp?: string; payload?: { role?: string } };
// What Claude Code and Codex write when the agent answers.
const isAnswer = ({ type, payload }: Line) =>
  type === "assistant" ||
  (type === "response_item" && payload?.role === "assistant");

const records = openRecords(diskHere);

// The time of the last answer of each agent before `before`.
async function lastAnswers(
  tool: Orchestrator,
  agentIds: string[],
  before: number,
) {
  const found = (await tool.records!(agentIds)).filter((r) => !("unread" in r));
  const located = await records.locate(
    found as Parameters<typeof records.locate>[0],
  );
  const times = new Map<string, number>();
  for (const [record, { files }] of located)
    for (const { path } of files)
      for (const text of await linesOf(path).catch(() => [])) {
        if (!text.includes('"timestamp"')) continue;
        let line: Line;
        try {
          line = JSON.parse(text) as Line;
        } catch {
          continue;
        }
        const at = Date.parse(line.timestamp ?? "");
        if (!isAnswer(line) || !(at <= before)) continue;
        times.set(record.agentId, Math.max(at, times.get(record.agentId) ?? 0));
      }
  return times;
}

const seconds = (ms: number) => (ms / 1000).toFixed(1) + " s";

function report(rows: Map<string, number[]>) {
  if (!rows.size) console.log("No case.");
  for (const [what, found] of rows) {
    const sorted = found.toSorted((a, b) => a - b);
    const middle = sorted.length >> 1;
    const median =
      sorted.length % 2
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2;
    console.log(
      `${what}: ${sorted.length} cases, median ${seconds(median)}, longest ${seconds(sorted.at(-1)!)}`,
    );
  }
}

const add = (rows: Map<string, number[]>, what: string, value: number) =>
  rows.set(what, [...(rows.get(what) ?? []), value]);

// Without its command, a tool is never asked again. Another failure is only one look less.
const notInstalled = (error: NodeJS.ErrnoException) =>
  error.code === "ENOENT" ? null : undefined;

async function delays(minutes: number) {
  const until = Date.now() + minutes * 60_000;
  const rows = new Map<string, number[]>();
  const asked = new Map<string, number>();
  const unread = new Map<string, number>();
  await Promise.all(
    tools.map(async (tool) => {
      // When each agent was first seen at work.
      const before = new Map<string, number>();
      while (Date.now() < until) {
        const found = await tool.glance().catch(notInstalled);
        const seen = Date.now();
        if (found === null) return;
        const since = new Map<string, number>();
        for (const { id, state } of found ?? []) {
          if (state === "working" || state === "waits")
            before.set(id, before.get(id) ?? seen);
          else if (before.has(id)) {
            since.set(id, before.get(id)!);
            before.delete(id);
          }
        }
        const rested = [...since.keys()];
        asked.set(tool.id, (asked.get(tool.id) ?? 0) + 1);
        if (rested.length) {
          const times = await lastAnswers(tool, rested, seen).catch(
            () => new Map<string, number>(),
          );
          for (const id of rested) {
            const at = times.get(id);
            // An older answer is not the one of this turn.
            if (at && at >= since.get(id)! - 60_000)
              add(rows, tool.id, seen - at);
            else unread.set(tool.id, (unread.get(tool.id) ?? 0) + 1);
          }
        }
        await wait(1000);
      }
    }),
  );
  for (const { id } of tools)
    console.log(
      `${id}: ${asked.get(id) ?? 0} lists, ${unread.get(id) ?? 0} ends without a readable answer`,
    );
  report(rows);
}

// A later start than this one waited for something else.
const mostGap = 5 * 60_000;

async function gaps(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  const launches = db
    .prepare("SELECT record FROM assignments")
    .all()
    .flatMap((row) => {
      const found = assignment.safeParse(JSON.parse(String(row.record)));
      return found.success ? [found.data] : [];
    });
  db.close();
  const rows = new Map<string, number[]>();
  const workflows = Map.groupBy(launches, (a) => a.workflow);
  workflows.delete(undefined);
  const agentOf = (a: Assignment) => a.agentId ?? a.existingAgentId;
  for (const found of workflows.values()) {
    const inOrder = found.toSorted((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    );
    for (const [at, next] of inOrder.entries()) {
      const started = Date.parse(next.createdAt);
      let end = 0;
      for (const tool of tools) {
        const ids = inOrder
          .slice(0, at)
          .filter((a) => a.orchestrator === tool.id)
          .flatMap((a) => agentOf(a) ?? []);
        if (!ids.length) continue;
        const times = await lastAnswers(tool, ids, started).catch(
          () => new Map<string, number>(),
        );
        end = Math.max(end, ...times.values());
      }
      if (end && started - end <= mostGap)
        add(rows, next.profile, started - end);
    }
  }
  report(rows);
}

const database = flag("--gaps");
console.log(
  `Load ${loadavg()
    .map((n) => n.toFixed(1))
    .join(", ")}.`,
);
if (database) await gaps(database);
else await delays(Number(flag("--minutes") ?? 20));

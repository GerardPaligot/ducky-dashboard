import { z } from "zod";
import { criteriaOf } from "../../shared/criteria.ts";
import { ofTeam } from "../../shared/outside.ts";
import { type Standing } from "../../shared/schema/outside.ts";
import {
  type Commands,
  type Kept,
  type Line,
  type Writers,
} from "../../shared/schema/task-commands.ts";
import { type Relation, type Task } from "../../shared/schema/tasks.ts";
import { StillReading, type Late } from "../../server/sources/cache.ts";
import { OwnedFailure, runOwned } from "../../server/sources/owner-command.ts";
import { ageOf, explain } from "../../server/sources/problems.ts";
import { Refusal } from "../../server/refusal.ts";
import {
  NotThere,
  type Adapter,
  type Home,
  type Linked,
  type Missing,
  type TasksReads,
  type Tools,
} from "../../server/sources/roles.ts";
import { idOf, mylist, partsOf } from "./index.ts";
import { createKept } from "./kept.ts";
import { readLines } from "./lines.ts";

const output = z.object({ stdout: z.string(), stderr: z.string() });

const standings: Record<Writers, Standing> = {
  me: "owner",
  team: "team",
  others: "unknown",
};

const digestOf = ({ text = "", title }: Line) => JSON.stringify([title, text]);

function missingIn({ skipped: { count, reasons } }: Kept): Missing | undefined {
  if (!count) return;
  const lines = count === 1 ? "1 line was" : `${count} lines were`;
  return { text: `${lines} not understood. ${reasons[0]}` };
}

function create({ gate, lists, pace, read }: Tools): { tasks: TasksReads } {
  // Every command goes through the log of the failures, which keeps no part of it.
  const run = async (command: string, ...args: string[]) =>
    output.parse(await read(mylist.command, [command, ...args]));
  async function tryList(command: string) {
    const { stderr, stdout } = await run(command);
    return readLines(stdout, stderr);
  }
  const kept = createKept({ gate, lists, pace }, ({ list }) => tryList(list));
  const listOf = ({ tasks }: Pick<Home, "tasks">) => tasks.id!;

  // The tasks of these lines. The text stays out, because every page has the tasks.
  function toTasks(list: string, value: Kept, lines: Line[]): Task[] {
    const commands = lists.get(list);
    const rows = new Map(value.rows.map((r) => [r.id, r]));
    const closed = kept.closedIn(list);
    const isDone = ({ id, state }: Line) =>
      state === "done" || closed.has(idOf(list, id));
    const related = (ids: string[]): Relation => {
      const found = ids.flatMap((id) => rows.get(id) ?? []);
      return {
        tasks: found.map((r) => ({
          ...{ id: idOf(list, r.id), title: r.title, url: r.url ?? "" },
          completed: isDone(r),
        })),
        unchecked: ids.length - found.length,
      };
    };
    const waiting = new Map<string, string[]>();
    for (const { blockedBy, id } of value.rows)
      for (const blocker of new Set(blockedBy))
        waiting.set(blocker, [...(waiting.get(blocker) ?? []), id]);
    return lines.map((line) => ({
      ...{ id: idOf(list, line.id), title: line.title, url: line.url ?? "" },
      ...{ completed: isDone(line), openSubtasks: 0 },
      project: commands?.name,
      projects: [{ id: list, name: commands?.name ?? "" }],
      labels: line.labels,
      assignee: line.assignee,
      changedAt: line.changedAt,
      readAt: value.readAt,
      // Without it, nobody knows what blocks the task.
      relations: line.blockedBy && {
        blockedBy: related([...new Set(line.blockedBy)]),
        blocking: related(waiting.get(line.id) ?? []),
      },
      // Only for the label: a start reads it again.
      outside: commands?.writers === "others" ? {} : undefined,
    }));
  }
  const listed = async (home: Home, late?: Late) => {
    const list = listOf(home);
    const value = await kept.read(list, late);
    return {
      listed: toTasks(list, value, value.rows).map((task) => ({ task })),
      missing: missingIn(value),
    };
  };

  const lineOf = (lines: Line[] | undefined, own: string) =>
    lines?.find((r) => r.id === own);
  // The task as it was last seen, also when it left the list.
  function lastSeen(id: string): { line: Line; value: Kept } | undefined {
    const { list, own } = partsOf(id)!;
    const value = kept.peek(list);
    const line = lineOf(value?.rows, own) ?? lineOf(value?.past, own);
    return value && line && { line, value };
  }
  function peek(id: string) {
    const found = lastSeen(id);
    if (!found) return;
    const [task] = toTasks(partsOf(id)!.list, found.value, [found.line]);
    return { task: { ...task, linkedOnly: true } };
  }
  const beside: Linked = {
    due: () => false,
    peek,
    read: async (id) => peek(id),
  };
  // From a list that is good now.
  async function find(id: string) {
    await kept.read(partsOf(id)!.list);
    const found = lastSeen(id);
    if (!found) throw new NotThere("This task is not in your list any more.");
    return found;
  }

  function doneOf(id: string): Commands["done"] {
    const commands = lists.get(partsOf(id)!.list);
    return commands?.confirmedAt ? commands.done : undefined;
  }
  const tasks: TasksReads = {
    list: listed,
    async own(home, late) {
      const { listed: all, missing } = await listed(home, late);
      const mine = new Set(all.map(({ task }) => task.id));
      return { listed: all, mine, whole: true, missing };
    },
    last(home) {
      const list = listOf(home);
      const value = kept.peek(list);
      return value?.readAt === undefined
        ? undefined
        : toTasks(list, value, value.rows);
    },
    readAt: (home) => kept.peek(listOf(home))?.readAt,
    // The list has its own times, whoever asks.
    forget() {},
    beside: async () => beside,
    besideList: async () => beside,
    explain(error, what, readAt) {
      if (error instanceof OwnedFailure)
        return `${mylist.name}: ${error.reason}${ageOf(readAt)}`;
      if (error instanceof Refusal || error instanceof StillReading)
        return explain(mylist.name, error, { readAt, what });
      return `${mylist.name} could not be read.${ageOf(readAt)}`;
    },
    async check({ tasks: { id = "" } }) {
      const { name } = kept.commandsOf(id);
      await kept.read(id, undefined, false);
      return { name };
    },
    async detail(id) {
      const { line, value } = await find(id);
      const [task] = toTasks(partsOf(id)!.list, value, [line]);
      return {
        ...{ ...task, digest: digestOf(line) },
        criteria: criteriaOf(line.text),
      };
    },
    async state(id) {
      const { list, own } = partsOf(id)!;
      const { rows, skipped } = await kept.read(list);
      const line = lineOf(rows, own);
      // It can be on a line that was not understood.
      if (!line && skipped.count)
        throw new OwnedFailure("failed", "A line was not understood.");
      return (
        line && {
          title: line.title,
          state:
            line.state === "done" || kept.closedIn(list).has(id)
              ? "complete"
              : "open",
        }
      );
    },
    async wrote(id) {
      const { list } = partsOf(id)!;
      await kept.read(list);
      return lists.get(list)?.writers === "me";
    },
    // From the list and not from the line, because a task can leave the list.
    hasOutside: async (id) =>
      !ofTeam(standings[kept.commandsOf(partsOf(id)!.list).writers]),
    linkedPulls: async () => [],
    async origin(id) {
      const { line } = await find(id);
      const { name, writers } = kept.commandsOf(partsOf(id)!.list);
      return {
        ...{ title: line.title, body: line.text ?? "", author: name },
        ...{ standing: standings[writers], digest: digestOf(line) },
        given: true,
      };
    },
    tryList,
    marks: {
      ready: (id) => doneOf(id) !== undefined,
      async run(id) {
        // Nothing that is wrong now reaches the command, whatever was checked before.
        const { list, own } = partsOf(id) ?? {};
        const done = list && doneOf(id);
        if (!done || !own)
          throw new OwnedFailure("failed", "There is no confirmed command.");
        const why = await lists.whyRefused(done);
        if (why) throw new OwnedFailure("failed", why);
        await run(done, own);
      },
    },
    kept: {
      name: "mylist",
      keyOf: listOf,
      peek: (list) => kept.peek(list),
      readAt: (list) => kept.peek(list)?.readAt,
      // It is in a table of its own.
      restore() {},
    },
  };
  return { tasks };
}

export default {
  create,
  command:
    () =>
    (_, [text, ...args]) =>
      runOwned(text, args),
} satisfies Adapter;

import {
  type Commands,
  type Kept,
  type Line,
} from "../../shared/schema/task-commands.ts";
import { StillReading, waits, type Late } from "../../server/sources/cache.ts";
import { OwnedFailure } from "../../server/sources/owner-command.ts";
import { type Tools } from "../../server/sources/roles.ts";
import { mylist, partsOf } from "./index.ts";
import { type Read } from "./lines.ts";

// The last list of each command. The command runs every 5 minutes at most, whoever asks and
// whatever it gave, or after a click on the computer of Ducky.

const every = 1000 * mylist.tasks!.readEvery!;

const mostPast = 1000;
const mostPastText = 2_000_000;

const interrupted = "Ducky stopped while the command ran.";

const failed = (reason: string) => new OwnedFailure("failed", reason);

// The tasks that left the list, the latest first.
function pastOf(rows: Line[], before?: Kept) {
  const now = new Set(rows.map((r) => r.id));
  const seen = new Set<string>();
  let room = mostPastText;
  return [...(before?.rows ?? []), ...(before?.past ?? [])]
    .filter(({ id }) => {
      const isNew = !now.has(id) && !seen.has(id);
      seen.add(id);
      return isNew;
    })
    .slice(0, mostPast)
    .filter((row) => (room -= JSON.stringify(row).length) >= 0);
}

export function createKept(
  { gate, lists, pace }: Pick<Tools, "gate" | "lists" | "pace">,
  load: (commands: Commands) => Promise<Read>,
) {
  const known = new Map<string, Kept>();
  const running = new Map<string, Promise<Kept>>();
  // The tasks that were just closed, by their whole ID, and when.
  const closed = new Map<string, number>();

  function peek(id: string) {
    const found = known.get(id) ?? lists.kept(id);
    if (found) known.set(id, found);
    return found;
  }
  function keep(id: string, value: Kept) {
    known.set(id, value);
    lists.keep(id, value);
  }
  // Refuses a list whose commands the owner did not confirm.
  function commandsOf(id: string) {
    const found = lists.get(id);
    if (!found) throw failed("Its commands are not in Ducky any more.");
    if (!found.confirmedAt)
      throw failed(`Confirm the commands of ${found.name} again.`);
    return found;
  }
  function isDue(id: string, { revision }: Commands) {
    const last = peek(id);
    if (!last) return true;
    const age = Date.now() - last.startedAt;
    return (
      last.revision !== revision ||
      age >= every ||
      // The clock went back.
      age < 0 ||
      pace.clickedHereAt() > last.startedAt
    );
  }
  function problemOf(id: string, { problem, readAt, startedAt }: Kept) {
    if (problem !== undefined) return problem;
    // The last run has no end.
    return readAt === startedAt || running.has(id) ? undefined : interrupted;
  }

  async function run(id: string, commands: Commands): Promise<Kept> {
    const startedAt = Date.now();
    const { revision } = commands;
    const before = peek(id);
    const none = { rows: [], past: [], skipped: { count: 0, reasons: [] } };
    // First, so that a restart does not run it again.
    const started: Kept = { ...none, ...before, revision, startedAt };
    keep(id, started);
    try {
      const why = await lists.whyRefused(commands.list);
      if (why) throw failed(why);
      const { rows, skipped } = await load(commands);
      const value: Kept = {
        ...{ revision, startedAt, readAt: startedAt },
        ...{ rows, past: pastOf(rows, before), skipped },
      };
      keep(id, value);
      for (const [task, at] of closed)
        if (partsOf(task)?.list === id && at < startedAt) closed.delete(task);
      return value;
    } catch (error) {
      const problem =
        error instanceof OwnedFailure ? error.reason : "It could not be read.";
      keep(id, { ...started, problem });
      throw error;
    }
  }
  // Joins the run that goes on. Another list never waits for it.
  function start(id: string, commands: Commands, isUsed: boolean) {
    const now = running.get(id);
    if (now) return now;
    // No project uses a list that is checked before its first one.
    if (isUsed) gate.check("tasks", keyOf(id));
    const next = run(id, commands).finally(() => running.delete(id));
    // Before the first wait inside of `run`, nobody else can ask.
    running.set(id, next);
    next.catch(() => {});
    return next;
  }

  // For a page: what is known, at once.
  function older(id: string, late: Late) {
    const last = peek(id);
    let refusal: unknown;
    try {
      const commands = commandsOf(id);
      if (isDue(id, commands)) void start(id, commands, true);
    } catch (error) {
      refusal = error;
    }
    if (last?.readAt === undefined) {
      if (refusal) throw refusal;
      const problem = last && problemOf(id, last);
      throw problem === undefined ? new StillReading() : failed(problem);
    }
    // A pause is no failure, so only the others are said.
    const problem =
      refusal instanceof OwnedFailure ? refusal.reason : problemOf(id, last);
    if (problem !== undefined) late(failed(problem), last.readAt);
    return last;
  }

  // Without `late`, the caller decides on the answer, so it gets a good one or the failure.
  async function read(id: string, late?: Late, isUsed = true): Promise<Kept> {
    if (late) return older(id, late);
    const commands = commandsOf(id);
    if (!running.has(id) && !isDue(id, commands)) {
      const last = peek(id)!;
      const problem = problemOf(id, last);
      if (problem !== undefined) throw failed(problem);
      return last;
    }
    // The one that runs can be from before a change of the commands.
    const isOld = running.has(id) && peek(id)?.revision !== commands.revision;
    const next = start(id, commands, isUsed);
    // Planned work tries again a minute later, and nothing else waits meanwhile.
    if (waits.getStore()?.patient) throw new StillReading();
    if (!isOld) return next;
    await next.catch(() => {});
    return read(id, late, isUsed);
  }

  return {
    read,
    peek,
    commandsOf,
    // Whether a task was closed since the last list.
    isClosed: (id: string) => closed.has(id),
    settle(id: string, open: boolean) {
      const { list, own } = partsOf(id)!;
      const row = peek(list)?.rows.find((r) => r.id === own);
      if (open || (row && row.state !== "done")) closed.set(id, Date.now());
    },
  };
}

// The key of a list, as the gate knows it.
const keyOf = (id: string) =>
  mylist.tasks!.keyOf({ repository: "", tasks: { tracker: "mylist", id } });

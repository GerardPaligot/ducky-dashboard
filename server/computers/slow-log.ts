import { AsyncLocalStorage } from "node:async_hooks";
import { loadavg } from "node:os";
import { orchestratorId } from "../../shared/schema/tools.ts";

// What the log says when another computer takes too long. It has no name, no address and no path.

export type Part =
  "the connection" | "Git" | "files" | "agent tool" | "another command";

// A small question over the connection, without the time that Ducky itself was busy meanwhile.
export type Pulse = {
  ms: number;
  busy: number;
  // It reached its limit, and `ms` is how long Ducky really waited.
  isOver?: true;
};

export type SlowQuestion = {
  part: Part;
  // Since the question was asked.
  ms: number;
  // The second line, which has only the part and the time.
  answered?: true;
  // Undefined without a connection.
  pulse?: Pulse;
  // How many ms Ducky itself was late, at the limit and during the small question.
  behind?: number;
  load?: number;
};

// The questions that are open for the list that is being read.
export const listing = new AsyncLocalStorage<Set<{ part: Part }>>();

// How long the small question can take.
export const pulseLimit = 5000;

const slowPulse = 1000;

const tools: readonly string[] = orchestratorId.options;

export function partOf(op: string, args: Record<string, unknown>): Part {
  if (op === "hello" || op === "listen") return "the connection";
  if (op !== "run") return "files";
  const [path] = args.argv as string[];
  const program = path.slice(path.lastIndexOf("/") + 1);
  if (program === "git") return "Git";
  // A tool can have a longer name on another system.
  return tools.some((t) => program === t || program.startsWith(t + "-"))
    ? "agent tool"
    : "another command";
}

const seconds = (ms = 0) => `${(ms / 1000).toFixed(1)} s`;

function connectionText(pulse: Pulse | undefined) {
  if (!pulse) return "not connected";
  const { isOver, ms } = pulse;
  return `connected, answers in ${isOver ? `more than ${Math.round(ms / 1000)} s` : seconds(ms)}`;
}

export function slowLine(
  number: number,
  { answered, behind, load = 0, ms, part, pulse }: SlowQuestion,
) {
  const start = `Another computer (${number}) · slow · ${part}`;
  return answered
    ? `${start} · answered after ${seconds(ms)}`
    : `${start} · no answer after ${seconds(ms)} · ${connectionText(pulse)} · Ducky ${seconds(behind)} behind · load ${load.toFixed(1)}`;
}

// Reports a question that took too long. Gives what reports its late answer, always as the second
// line and with the same part, because the small question can take longer than that answer.
export function reportSlow(
  say: (question: SlowQuestion) => void,
  // Without `limit`, the other computer ended the question at its own one.
  { part, start, limit }: { part: Part; start: number; limit?: number },
  pulse: () => Promise<Pulse | undefined>,
) {
  const since = () => Date.now() - start;
  const ms = since();
  const load = loadavg()[0];
  const late = limit === undefined ? 0 : Math.max(0, ms - limit);
  const first = pulse().then((pulse) => {
    const slow = pulse && pulse.ms > slowPulse ? "the connection" : part;
    const behind = late + (pulse?.busy ?? 0);
    say({ part: slow, ms, pulse, behind, load });
    return slow;
  });
  return () => {
    const ms = since();
    void first.then((part) => say({ part, ms, answered: true }));
  };
}

import { AsyncLocalStorage } from "node:async_hooks";
import { loadavg } from "node:os";
import { orchestratorId } from "../../shared/schema/tools.ts";

// What the log says when another computer takes too long. It has no name, no address and no path.

export type Part =
  "the connection" | "Git" | "files" | "agent tool" | "another command";

export type SlowQuestion = {
  part: Part;
  // Since the question was asked.
  ms: number;
  // The second line, which has only the part and the time.
  answered?: true;
  // SSH, when Ducky stopped waiting.
  connected?: boolean;
  // The ms of a small question over SSH. Absent if it failed.
  pulse?: number;
  // The ms between the limit and when its timer really ran.
  behind?: number;
  load?: number;
};

// The questions over SSH that are open for the list that is being read.
export const listing = new AsyncLocalStorage<Set<{ part: Part }>>();

// How long the small question can take.
export const pulseLimit = 5000;

const slowPulse = 1000;

const tools: readonly string[] = orchestratorId.options;

export function partOf(op: string, args: Record<string, unknown>): Part {
  if (op === "hello" || op === "listen") return "the connection";
  if (op !== "run") return "files";
  const [program] = args.argv as string[];
  if (program === "git") return "Git";
  return tools.includes(program) ? "agent tool" : "another command";
}

const seconds = (ms = 0) => `${(ms / 1000).toFixed(1)} s`;

export function slowLine(
  number: number,
  { answered, behind, connected, load = 0, ms, part, pulse }: SlowQuestion,
) {
  const isSshSlow = connected && (pulse === undefined || pulse > slowPulse);
  const start = `Another computer (${number}) · slow · ${isSshSlow ? "the connection" : part}`;
  if (answered) return `${start} · answered after ${seconds(ms)}`;
  const ssh = !connected
    ? "SSH not connected"
    : `SSH connected, answers in ${pulse === undefined ? `more than ${pulseLimit / 1000} s` : seconds(pulse)}`;
  return `${start} · no answer after ${seconds(ms)} · ${ssh} · Ducky ${seconds(behind)} behind · load ${load.toFixed(1)}`;
}

// Reports a question at its limit. Gives what reports its late answer, always as the second one,
// because the small question can take longer than that answer.
export function reportSlow(
  say: (question: SlowQuestion) => void,
  { part, start, limit }: { part: Part; start: number; limit: number },
  connected: boolean,
  pulse: () => Promise<number | undefined>,
) {
  const since = () => Date.now() - start;
  const ms = since();
  const load = loadavg()[0];
  const behind = Math.max(0, ms - limit);
  const first = pulse().then((pulse) =>
    say({ part, ms, connected, pulse, behind, load }),
  );
  return () => {
    const ms = since();
    void first.then(() => say({ part, ms, answered: true }));
  };
}

// The results as a sheet, for the export of the page.
import { authorOf, stepsById, workedFor } from "./results.ts";
import { type Results, type Waits } from "./schema/results.ts";

const columns = [
  ...["record", "id", "bot", "use", "task", "pull", "started", "ended"],
  ...["end", "reason", "worked_ms", "waited_place_ms", "waited_ci_ms"],
  ...["waited_you_ms", "asked_ms", "model", "reasoning", "account"],
  ...["instructions", "findings", "input_tokens", "output_tokens"],
  ...["cache_read_tokens", "cache_write_tokens", "cost_usd", "result"],
  ...["commit", "lines", "files", "importance", "problem", "by_you", "type"],
  ...["ci_failures", "sent_back", "conflicts", "questions", "changes"],
  ...["caused_by", "kind", "part"],
] as const;

type Row = Partial<Record<(typeof columns)[number], string | number>>;

// A sheet runs a cell that starts with one of these.
const cell = (value: string | number = "") => {
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

// One line for each step, finding, pull request, task and problem. `nameOf` gives the name
// of a bot.
export function toCsv(
  results: Results,
  nameOf: (botId: string) => string | undefined,
): string {
  const steps = stepsById(results);
  const bot = (id?: string) => (id ? (nameOf(id) ?? id) : "Unknown");
  const waits = ({ place, ci, you }: Waits): Row => ({
    ...{ waited_place_ms: place, waited_ci_ms: ci, waited_you_ms: you },
  });
  const rows: Row[] = [
    ...results.steps.map((s): Row => {
      const { amount, tokens } = s.cost?.known ?? {};
      return {
        ...{ record: "step", id: s.id, use: s.use, task: s.taskId },
        ...{ bot: s.botId ? bot(s.botId) : "", pull: s.pull },
        ...{ started: s.startedAt, ended: s.endedAt, end: s.end },
        ...{ reason: s.reason, worked_ms: workedFor(s), asked_ms: s.asked },
        ...waits(s.waited),
        ...{ model: s.model, reasoning: s.reasoning, account: s.account },
        ...{ instructions: s.instructions, findings: s.findings },
        ...{ input_tokens: tokens?.input, output_tokens: tokens?.output },
        cache_read_tokens: tokens?.cacheRead,
        cache_write_tokens: tokens?.cacheWrite,
        cost_usd: amount,
      };
    }),
    ...results.findings.map((f): Row => ({
      ...{ record: "finding", id: f.id, bot: bot(authorOf(f, steps)) },
      ...{ pull: f.pull, started: f.at, result: f.fate, commit: f.commit },
      ...{ lines: f.lines, importance: f.importance, problem: f.problem },
      ...{ by_you: f.byYou && "yes", kind: f.kind, part: f.part },
    })),
    ...results.pulls.map((p): Row => ({
      ...{ record: "pull", id: p.url, pull: p.number, ended: p.mergedAt },
      ...{ end: p.state, type: p.type, lines: p.lines, files: p.files },
      ci_failures: p.failures,
    })),
    ...results.works.map((w): Row => ({
      ...{ record: "task", id: w.id, task: w.taskId, pull: w.pull },
      ...{ started: w.startedAt, ...waits(w.waited) },
      ...{ sent_back: w.sentBack, conflicts: w.conflicts },
      ...{ questions: w.questions, asked_ms: w.asked, changes: w.changes },
    })),
    ...results.causes.map(({ at, cause, item }): Row => ({
      ...{ record: "problem", started: at, caused_by: cause },
      ...("taskId" in item ? { task: item.taskId } : { pull: item.pull }),
    })),
  ];
  return [
    columns.join(","),
    ...rows.map((row) => columns.map((c) => cell(row[c])).join(",")),
  ].join("\r\n");
}

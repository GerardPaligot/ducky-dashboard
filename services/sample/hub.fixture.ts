import { type Read } from "../../server/sources/run.ts";
import { type Change, type TaskRow } from "./server.ts";

const failure = (stderr: string) => Object.assign(Error("private"), { stderr });

export const repository = "sample:example/app";

// Who uses Ducky, as `workflows.fixture.ts` calls them.
export const owner = "sample-owner";

// The sample with one repository, whose command answers from these lists.
export function sampleHub() {
  const state = {
    tasks: [1, 2, 3].map((number): TaskRow => ({
      ...{ number, title: "Task " + number, text: "", author: owner },
      open: true,
    })),
    changes: [] as Change[],
    // The latest commit of the default branch.
    head: "a".repeat(40),
    // It does not answer.
    down: false,
    // Every command that was sent.
    asked: [] as string[][],
  };
  const answers: Record<string, (...args: string[]) => unknown> = {
    me: () => owner,
    tasks: () => state.tasks,
    task: (number) => state.tasks.find((t) => t.number === Number(number)),
    changes: () => state.changes,
    branch: () => ({
      ...{ repository, branch: "main", commit: state.head },
      url: `https://sample.test/example/app/commits/${state.head}`,
      ...{ readAt: new Date().toISOString(), state: { kind: "passed" } },
    }),
    files: () => [{ path: "src/app.ts", status: "changed", lines: 10 }],
    rerun: () => "",
    // It ends the tasks that the change names, as its text asks.
    merge(number, _method, head) {
      const change = state.changes.find((c) => c.number === Number(number))!;
      if (change.head !== head) throw failure("refused: The change moved.");
      change.state = "MERGED";
      for (const task of state.tasks)
        if (change.text.includes(`/tasks/${task.number}`)) task.open = false;
      return "";
    },
  };
  const run: Read = async (command, args) => {
    if (command !== "sample") throw Error("Only the sample is here");
    state.asked.push(args);
    if (state.down) throw failure("error connecting to sample.test");
    const [what, about, ...rest] = args;
    if (about !== undefined && about !== repository) throw failure("not found");
    const answer = answers[what](...rest);
    if (answer === undefined) throw failure("not found");
    return structuredClone(answer);
  };
  return { state, run };
}

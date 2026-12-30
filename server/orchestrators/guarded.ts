import { NotStarted } from "../refusal.ts";
import { type Orchestrator } from "./index.ts";

// What a start or a message is about. Each caller has to say it.
export type About = { taskIds: [string, ...string[]] } | { none: string };

// The owner did not confirm the text of this task yet. The same start works after that.
export class NotConfirmed extends NotStarted {
  readonly taskId: string;
  constructor(taskId: string, message: string) {
    super(message, true);
    this.taskId = taskId;
  }
}

// A tool for code that starts nothing and sends nothing.
export type ToolReads = Omit<
  Orchestrator,
  "launch" | "launchIn" | "send" | "reply"
>;

type Raw = Required<Orchestrator>;
type Answer<Name extends "launch" | "launchIn" | "send" | "reply"> = ReturnType<
  Raw[Name]
>;

// The tool that everything in Ducky uses. `server/outside.ts` makes it from the one of a
// service.
export type GuardedTool = ToolReads & {
  launch(
    source: Parameters<Raw["launch"]>[0],
    base: string,
    branch: string,
    request: Parameters<Raw["launch"]>[3],
    ready: (() => Promise<void>) | undefined,
    about: About,
  ): Answer<"launch">;
  launchIn(
    ...given: [...Parameters<Raw["launchIn"]>, about: About]
  ): Answer<"launchIn">;
  send(...given: [...Parameters<Raw["send"]>, about: About]): Answer<"send">;
  reply?(
    ...given: [...Parameters<Raw["reply"]>, about: About]
  ): Answer<"reply">;
};

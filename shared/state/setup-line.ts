import { type Bot } from "../schema/bots.ts";
import { type ProfileId } from "../schema/profiles.ts";

// A line of the workflow of a project, as the page shows it.

export type Mark = "on" | "off" | "you";

export type WorkflowLineId =
  | "design"
  | "code"
  | "pull"
  | "review"
  | "fix"
  | "final"
  | "merge"
  | "conflicts"
  | "blocked"
  | "lessons"
  | "garden"
  | "compass";

export type WorkflowLine = {
  id: WorkflowLineId;
  title: string;
  mark: Mark;
  // Who does it, or a few words.
  bots?: Bot[];
  says?: string;
  // What it does, when that is not the usual.
  only?: string;
  // Why the step does not work, or only in part, and what solves it: another line, the bots
  // of the project, or to remove what does not fit any more. An open line shows it.
  note?: { text: string; go?: "review" | "final" | "team"; remove?: true };
  // What a bot must do here, when the project has none that can.
  missing?: ProfileId[];
};

// Why the owner completes the task of a result, and not Ducky.
import { callsOut, isWritten, resultOf } from "../shared/completions.ts";
import { wentLate } from "../shared/later.ts";
import { leakOf } from "../shared/local.ts";
import {
  type Completion,
  type CompletionEvent,
} from "../shared/schema/completions.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { tasksIn, tasksOf } from "../services/index.ts";
import { uncovered } from "../shared/splits.ts";
import { endedSplit } from "./splits-end.ts";
import { askWhyClick } from "./merge.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { readTitles } from "./titles.ts";
import { noCode } from "./turns.ts";
import { type HiddenTitle } from "../shared/lessons.ts";

export const callsSomebody =
  "The result has a mention or a command, which can call somebody or start a bot.";

export function createYours({
  mergesFor,
  recent,
  services,
  stores,
}: {
  // Whether the Chief of Staff completes the tasks, for an answer of this time.
  mergesFor: (sourceId: string, at: string) => boolean;
  // What the pages share.
  recent: () => Promise<Snapshot>;
  services: Services;
  stores: Stores;
}) {
  // Why Ducky does not complete it by itself. Undefined when it can.
  return async function whyYours(
    value: Completion,
    judged: Extract<CompletionEvent, { kind: "judged" }>,
    project: DuckyProject,
  ): Promise<{ asks: string } | { wait: string } | undefined> {
    const { repository, sourceId } = project;
    const found = (why: string) => ({
      asks: `The check says that the result is complete: ${judged.reason} ${why}`,
    });
    const { commands, completes, name, own } = tasksOf(value.taskId);
    if (own) return found("Read it, then choose Done.");
    if (commands) return found("Read it, then complete the task.");
    if (!completes)
      return found(
        `Ducky never writes in ${name}, so complete the task there.`,
      );
    if (!mergesFor(sourceId, judged.at))
      return found("You complete the tasks of this project.");
    const run = stores.workflows.run(value.id) ?? { id: value.id };
    const started = (id: string) => !!stores.projects.assignment(id);
    if (wentLate(run, stores.designs, started))
      return found(
        "You did not answer a question about this task, so you complete it.",
      );
    const split = endedSplit(stores, value.id);
    if (split && uncovered(split).length)
      return found("You left out some criteria of this task.");
    try {
      if (await askWhyClick(services, [value.taskId]))
        return found(
          "Somebody who is not in the project wrote this task, so you complete it yourself.",
        );
    } catch {
      return { wait: "Ducky could not read who wrote this task." };
    }
    const { result } = resultOf(value)!;
    let titles: HiddenTitle[];
    try {
      titles = await readTitles(services, stores, recent, project);
    } catch {
      return { wait: `Ducky cannot check ${tasksIn(project.tasks).name}.` };
    }
    const leak = leakOf(result, [], titles);
    if (leak)
      return {
        asks: `The result has ${leak}, so Ducky does not publish it. Change the comment, then complete the task.`,
      };
    // A text of somebody else can be in it, and it would come from the account of the owner.
    if (!isWritten(value) && callsOut(result))
      return found(`${callsSomebody} Read the comment first.`);
    const commenter = await services
      .readCommenter(repository)
      .catch(() => undefined);
    if (!commenter) return { wait: noCode };
    if (commenter.audience === "public")
      return found("This repository is public, so you read the comment first.");
  };
}

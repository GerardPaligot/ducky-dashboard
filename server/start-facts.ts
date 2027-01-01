// What the page reads before a start, for the command. It asks the same handlers in this
// process, and decides nothing.
import { type z } from "zod";
import { accountChoices } from "../shared/schema/accounts.ts";
import { commenter } from "../shared/schema/comments.ts";
import { authorOffer } from "../shared/schema/conflicts.ts";
import { known, projectPulls } from "../shared/schema/known.ts";
import { launchModels } from "../shared/schema/launch.ts";
import {
  snapshot as shownSnapshot,
  type Snapshot,
} from "../shared/schema/snapshot.ts";
import { taskContext } from "../shared/schema/tasks.ts";
import { projectStart } from "../shared/schema/workflows.ts";
import { toolAnswer, type OrchestratorId } from "../shared/schema/tools.ts";
import { worktreeOffer } from "../shared/schema/worktrees.ts";
import { withKnown } from "../shared/state/known.ts";
import { newestIn, pageOf } from "../shared/state/page.ts";
import { withPaths } from "../shared/history.ts";
import { type Setup } from "../shared/start-build.ts";
import { type Context } from "./context.ts";
import { Refusal } from "./refusal.ts";
import { errorIn, type Call, type Route } from "./route.ts";
import * as features from "./routes/index.ts";

const params = (values: Record<string, string | undefined>) =>
  new URLSearchParams(
    Object.entries(values).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, value]],
    ),
  );

// The handlers of each Ducky. A test can run several.
const opened = new WeakMap<Context, Route[]>();

function routesOf(ducky: Context) {
  const routes =
    opened.get(ducky) ??
    [
      ...[features.accounts, features.comments, features.conflicts],
      ...[
        features.known,
        features.launch,
        features.projectPulls,
        features.projects,
      ],
      ...[features.snapshot, features.tasks, features.workflows],
      ...[features.tools, features.worktrees],
    ].flatMap((open) => open(ducky));
  opened.set(ducky, routes);
  return routes;
}

export function startFacts(ducky: Context) {
  async function read<Schema extends z.ZodType>(
    path: string,
    schema: Schema,
    names: Record<string, string> = {},
    query: Record<string, string | undefined> = {},
  ): Promise<z.infer<Schema>> {
    const route = routesOf(ducky).find(
      (r) => r.method === "GET" && r.path === path,
    )!;
    const call: Call = {
      ...{ params: names, query: params(query), value: undefined },
      remember() {},
    };
    const answer = await route.answer(call);
    if ("content" in answer)
      return schema.parse(JSON.parse(answer.content.toString("utf8")));
    if (answer.status !== 200)
      throw new Refusal(
        answer.status,
        errorIn(answer) ?? "Ducky could not read what this needs.",
      );
    return schema.parse(answer.body);
  }
  const newest = (data: Snapshot) =>
    newestIn(withPaths(data), ducky.latest.pulls, ducky.latest.tasks);
  return {
    // What the page knows of every project. A page can show an older answer first, but a start
    // needs what is there now.
    async overview(): Promise<Snapshot> {
      await ducky.work.recent();
      const [seen, found] = await Promise.all([
        read("/api/snapshot", shownSnapshot),
        read("/api/known", known),
      ]);
      return withKnown(newest(seen), found);
    },
    // What the page of a project shows beside it.
    async project(id: string, overview: Snapshot): Promise<Snapshot> {
      await ducky.projectView(id).recent();
      const seen = await read("/api/projects/:id", shownSnapshot, { id });
      const view = pageOf(overview, newest(seen), id);
      return { ...view, tasks: view.tasks.filter((t) => !t.linkedOnly) };
    },
    pulls: (id: string) =>
      read("/api/projects/:id/pulls", projectPulls, { id }),
    task: (id: string, task: string) =>
      read("/api/projects/:id/tasks/:task", taskContext, {
        ...{ id, task: encodeURIComponent(task) },
      }),
    commenter: (id: string) =>
      read("/api/projects/:id/commenter", commenter, { id }),
    base: (id: string) => read("/api/projects/:id/start", projectStart, { id }),
    author: (id: string, number: number) =>
      read(...(["/api/projects/:id/author", authorOffer, { id }] as const), {
        pr: String(number),
      }),
    worktree: (
      id: string,
      number: number,
      { computer, orchestrator }: { computer?: string; orchestrator: string },
    ) =>
      read(
        ...(["/api/projects/:id/worktree", worktreeOffer, { id }] as const),
        { pr: String(number), orchestrator, computer },
      ),
    tools: (
      { orchestrator }: { orchestrator: OrchestratorId },
      computer?: string,
    ) => read("/api/tools", toolAnswer, {}, { orchestrator, computer }),
    // `account` is the one of this Mac that the bot has, for a start on another computer.
    accounts: (
      { orchestrator, provider }: Setup,
      more: {
        project: string;
        computer?: string;
        account?: string;
        bot?: string;
      },
    ) =>
      read(
        "/api/accounts",
        accountChoices,
        {},
        {
          ...{ orchestrator, provider, ...more },
        },
      ),
    models: (
      { orchestrator, provider }: Setup,
      more: { account?: string; computer?: string },
    ) =>
      read(
        "/api/models",
        launchModels,
        {},
        {
          ...{ orchestrator, provider, ...more },
        },
      ),
  };
}

export type StartReads = ReturnType<typeof startFacts>;

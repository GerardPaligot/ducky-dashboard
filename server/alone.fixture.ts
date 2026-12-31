import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { withoutList } from "../shared/tasks.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { workId } from "../services/none/index.ts";
import { follow } from "./local.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";
import { world, type Home } from "./workflows.fixture.ts";

// A project without a task list and, unless a test says it, without a code service. Its
// lists are the real ones, and each command that Ducky starts for them is in `commands`.
export async function aloneWorld(
  t: TestContext,
  {
    remote,
    settings,
    without = { code: "none" },
    shows = true,
  }: Partial<Pick<Home, "remote" | "without">> & {
    settings?: Partial<Workflow>;
    // Whether the computer can show a folder.
    shows?: boolean;
  } = {},
) {
  const commands: string[] = [];
  const opened: string[] = [];
  const openFolder = async (path: string) => void opened.push(path);
  const lists = sourcesOf(async (command, args) => {
    commands.push([command, ...args].join(" "));
    throw Error("private");
  });
  // With a code service, its answers are the ones of the other tests.
  const { followWritten, readTaskDetail, readTaskState } = lists;
  const { lastListed, writtenTasks } = lists;
  const w = await world(t, settings, "paseo", {
    ...{ remote, without },
    tasks: withoutList,
    idOf: (n) => "example/app#" + n,
    reads: without.code
      ? { ...lists, openFolder: shows ? openFolder : undefined }
      : {
          ...{ followWritten, lastListed, readTaskDetail },
          ...{ readTaskState, writtenTasks },
        },
  });
  w.tasks.length = 0;
  const project = Object.assign(w, {
    commands,
    // The folders that the Mac showed.
    opened,
    // What the owner does in the main checkout.
    main: {
      merge: (branch: string) => memory.merge(w.root, branch),
      commit: (message = "Other work") => memory.commit(w.root, message),
    },
  });
  return Object.assign(project, {
    // What the form of a new agent sends: the text first, then its launch.
    async start(
      title = "Count the words",
      text = "Add a page with the number of words.\nIt works offline.",
    ) {
      const id = workId(crypto.randomUUID());
      const { body, status } = await w.post("written", {
        ...{ id, projectId: w.project.id, title, text },
      });
      assert.equal(status, 200, JSON.stringify(body));
      w.tasks.push({ id, title, text, url: "" } as (typeof w.tasks)[number]);
      const request = await w.launch(w.approved({ taskId: id }));
      return Object.assign(follow(project, request.requestId), { request, id });
    },
  });
}

export type Alone = Awaited<
  ReturnType<Awaited<ReturnType<typeof aloneWorld>>["start"]>
>;

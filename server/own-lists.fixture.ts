import { newDatabase } from "../testing/database.ts";
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { folder } from "../testing/folder.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type CommandsRequest } from "../shared/schema/task-commands.ts";
import { createContext } from "./context.ts";
import { memory } from "./repositories.fixture.ts";
import * as routes from "./routes/index.ts";
import { type Call } from "./route.ts";
import { fakeServices } from "./services.fixture.ts";
import { type Services } from "./services.ts";
import { createLimits } from "./sources/limits.ts";
import { createCommands } from "./sources/commands.ts";
import { guard } from "./sources/guard.ts";
import { createFailureLog } from "./sources/problems.ts";
import { createSources } from "./sources/sources.ts";

// A Ducky whose project reads its tasks from a file of the owner, with real commands. The
// other services do not answer.
export async function ownLists(t: TestContext, more: Partial<Services> = {}) {
  const files = folder("own");
  // A phone can choose it, because the owner sees it in their home folder.
  const root = join(files, "project");
  mkdirSync(root);
  memory.init(root);
  memory.commit(root, "base");
  const listFile = join(files, "list");
  // What Mark as done got, one line for each run.
  const doneFile = join(files, "done");
  const write = (...rows: object[]) =>
    writeFileSync(listFile, rows.map((r) => JSON.stringify(r) + "\n").join(""));
  write({ id: "a", title: "First" }, { id: "b", title: "Second" });
  const logged: string[] = [];
  const failures = createFailureLog((line) => logged.push(line));
  const limits = createLimits();
  const read = guard(
    createCommands({
      start: async () => {
        throw Error("Only a command of the owner runs here.");
      },
      way: () => assert.fail("No other service is asked"),
      variables: () => assert.fail("No other service is asked"),
    }),
    failures,
    limits,
  );
  const services: Services = {
    ...fakeServices,
    ...createSources(read, failures, limits),
    ...{
      failures,
      home: files,
      dbPath: newDatabase(join(folder("db"), "ducky.db")),
    },
    ...more,
  };
  let ducky = createContext(services);
  t.after(() => ducky.close());

  const request = (
    method: "GET" | "POST",
    path: string,
    value?: unknown,
    device?: Call["device"],
  ) => {
    const [name, query] = path.split("?");
    const route = Object.values(routes)
      .flatMap((of) => of(ducky))
      .find((r) => r.method === method && r.path === "/api/" + name);
    assert.ok(route, path);
    return Promise.resolve(
      route.answer({
        ...{ params: {}, query: new URLSearchParams(query), value, device },
        remember() {},
      }),
    ) as Promise<{ status: number; body: any }>;
  };
  const post = (path: string, value: unknown, device?: Call["device"]) =>
    request("POST", path, value, device);

  const commands: CommandsRequest = {
    ...{ name: "Sample list", list: `cat '${listFile}'` },
    ...{ done: `echo "$1" >> '${doneFile}'`, writers: "me", confirmed: true },
  };
  // Saves the commands, and gives the source of a project with them.
  async function save(change: Partial<CommandsRequest> = {}) {
    const { body, status } = await post("task-commands", {
      ...commands,
      ...change,
    });
    assert.equal(status, 200, JSON.stringify(body));
    return { tracker: "mylist", id: body.id as string };
  }
  const bind = (tasks: DuckyProject["tasks"], device?: Call["device"]) =>
    post(
      "projects",
      {
        ...{ sourceId: root, workspaceId: root, tasks },
        ...{ agents: "none", code: "none", orchestrators: [] },
      },
      device,
    );
  async function project(change: Partial<CommandsRequest> = {}) {
    const tasks = await save(change);
    const { body, status } = await bind(tasks);
    assert.equal(status, 200, JSON.stringify(body));
    return body.project as DuckyProject;
  }
  return {
    ...{ bind, commands, doneFile, files, listFile, logged, post, project },
    ...{ request, root, save, services, write },
    ducky: () => ducky,
    did: () =>
      existsSync(doneFile)
        ? readFileSync(doneFile, "utf8").trim().split("\n")
        : [],
    note: (text: string) => appendFileSync(doneFile, text + "\n"),
    restart(during = () => {}) {
      ducky.close();
      during();
      ducky = createContext({
        ...services,
        ...createSources(read, failures, limits),
        ...more,
      });
    },
  };
}

export type OwnLists = Awaited<ReturnType<typeof ownLists>>;

export const phone = { id: "phone", token: "sample" };

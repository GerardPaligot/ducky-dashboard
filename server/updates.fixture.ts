import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { mainAnswer } from "./fixture.ts";
import { enable } from "./prepared.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { once } from "node:events";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext } from "node:test";
import { updateStatus } from "../shared/schema/updates.ts";
import { createDucky } from "./server.ts";
import { type LinkState } from "./command-link.ts";
import { type Services } from "./services.ts";
import { branch } from "../services/github/health.fixture.ts";
import { readMain } from "../services/github/main.ts";
import { repositoryOf } from "../services/github/github.fixture.ts";
import { type Level } from "./sources/pace.ts";
import { gitId } from "./storage/release.ts";
import { openSettings } from "./storage/settings.ts";
import { openUpdates } from "./updates.ts";

export const id = (digit: string) => digit.repeat(40);
export const [live, older] = [id("a"), id("b")];
export const own = "example/ducky";

// A live release in a scratch folder, a GitHub and a job that only records.
export async function world(t: TestContext, launch?: () => Promise<unknown>) {
  const home = folder("updates");
  const app = join(home, "releases", live);
  for (const path of [
    join(app, "deploy/gateway"),
    join(home, "releases", older),
  ])
    mkdirSync(path, { recursive: true });
  writeFileSync(join(app, "deploy/mac-services.mjs"), "services");
  writeFileSync(join(app, "deploy/gateway/gateway.conf"), "gateway");
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({ repository: "github:" + own }),
  );
  writeFileSync(join(app, "release.json"), '{"date":"2026-01-01T00:00:00Z"}');
  symlinkSync(join("releases", live), join(home, "current"));
  symlinkSync(join("releases", older), join(home, "previous"));
  const dbPath = join(home, "projects.sqlite");
  const same = {
    services: gitId(join(app, "deploy/mac-services.mjs")),
    gateway: gitId(join(app, "deploy/gateway")),
  };
  type Commit = Parameters<typeof mainAnswer>[0][number];
  let main: Commit[] | undefined = [];
  // What the other repositories have.
  const others = new Map<string, Commit[]>();
  const settings = openSettings(join(home, "settings.json"));
  const started: string[][] = [];
  const prepared: string[][] = [];
  const stopped: string[] = [];
  let end = (_worked: boolean) => {};
  let duringRead = () => {};
  let refuse = false;
  let command: LinkState | undefined;
  let level: Level = "normal";
  // What GitHub says about the checks of these commits.
  let g: ReturnType<typeof branch> | undefined;
  const options = {
    folder: home,
    app,
    dbPath,
    limits: { level: () => level },
    ...{ own, settings },
    urlOf: (repository: string) => `https://sample.test/${repository}.git`,
    readMain: (repository: string) =>
      readMain(async (command, args) => {
        duringRead();
        const asked = repositoryOf(args);
        const commits = asked === own ? main : others.get(asked);
        if (!commits) throw Error("secret");
        if (g && !args.at(-1)!.includes("gateway"))
          return g.read(command, args);
        return mainAnswer(commits.map((c) => ({ ...same, ...c })));
      }, repository),
    start: async (_: string, args: string[]) => {
      if (refuse) throw Error("secret");
      started.push(args);
    },
    prepare(_: string, args: string[]) {
      prepared.push(args);
      let ends = (_worked: boolean) => {};
      const ended = new Promise<boolean>((resolve) => (ends = resolve));
      end = ends;
      const stop = () => {
        stopped.push(args[2]);
        ends(false);
      };
      return { ended, stop };
    },
  };
  // Ducky asks a tool only when it has a project.
  const projects = join(folder("updates-projects"), "projects.sqlite");
  enable(projects, "/ducky-test/app");
  const serve = async () => {
    const services = {
      ...fakeServices,
      updates: openUpdates(options),
      command: { installed: () => command },
      dbPath: projects,
      orchestrators: [
        {
          id: "paseo",
          inventory: async () => {
            await launch?.();
            throw Error("secret");
          },
        },
      ],
      readSources: async () => ({ tasks: [], prs: [], errors: {} }),
    } as unknown as Services;
    const server = createDucky(services).local.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const origin =
      "http://127.0.0.1:" + (server.address() as { port: number }).port;
    const status = async () =>
      updateStatus.parse(await (await fetch(origin + "/api/update")).json());
    let token = "";
    const post = async (path: string, body: unknown) => {
      token ||= (await (await fetch(origin + "/api/snapshot")).json()).csrf;
      const response = await fetch(origin + path, {
        method: "POST",
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          "X-Ducky-Token": token,
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    return { status, post };
  };
  return {
    ...(await serve()),
    serve,
    folder: home,
    dbPath,
    started,
    prepared,
    // The commits whose preparation Ducky asked for, or stopped.
    commits: () => ({ prepared: prepared.map((args) => args[2]), stopped }),
    // The last preparation ends. Without `made`, it had nothing to do.
    end(worked: boolean, made = worked) {
      if (made)
        mkdirSync(join(home, "ready", prepared.at(-1)![2]), {
          recursive: true,
        });
      end(worked);
    },
    duringRead: (step: () => void) => (duringRead = step),
    options,
    settings,
    publish: (...commits: Commit[]) => (main = commits),
    publishIn: (repository: string, ...commits: Commit[]) =>
      others.set(repository, commits),
    // The live version says where it comes from.
    comesFrom: (repository: string) =>
      writeFileSync(
        join(app, "release.json"),
        JSON.stringify({ date: "2026-01-01T00:00:00Z", repository }),
      ),
    checks: (commits: Parameters<typeof branch>[0]) => (g = branch(commits)),
    silence: () => (main = undefined),
    level: (value: Level) => (level = value),
    command: (value: LinkState) => (command = value),
    refuse: (value: boolean) => (refuse = value),
  };
}

export const ask = (type: string, commit: string) =>
  ["/api/update", { type, commit }] as const;

import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { commandName, outside, says, type Scene } from "./outages.fixture.ts";
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { cpSync } from "node:fs";
import { request, type IncomingMessage } from "node:http";
import { type AddressInfo } from "node:net";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buffer } from "node:stream/consumers";
import { type Route } from "./route.ts";
import { createDucky } from "./server.ts";
import { type Services } from "./services.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";

export const phone = "https://ducky.example.com";

// Where an answer has a shorter list than before, or nothing in its place.
function lost(before: unknown, after: unknown, at = ""): string[] {
  if (Array.isArray(before)) {
    if (!Array.isArray(after) || after.length < before.length) return [at];
    return before.flatMap((part, i) => lost(part, after[i], at + "." + i));
  }
  if (!before || typeof before !== "object") return [];
  if (!after || typeof after !== "object") return [at];
  return Object.entries(before).flatMap(([key, part]) =>
    says.test(key)
      ? []
      : lost(part, (after as Record<string, unknown>)[key], at + "." + key),
  );
}

// What an answer says about what it lacks.
const reasonsIn = (value: unknown, isReason = false): string[] =>
  value && typeof value === "object"
    ? Object.entries(value).flatMap(([key, part]) =>
        reasonsIn(part, isReason || says.test(key)),
      )
    : isReason && value
      ? [String(value)]
      : [];

// The routes that the scenes of each file ask. A new route needs a scene, and a line here.
export const routesOf = {
  final: [
    "/api/accounts",
    "/api/actions",
    "/api/answer",
    "/api/changes",
    "/api/check",
    "/api/check/screenshots/:id",
    "/api/command",
    "/api/computers",
    "/api/costs/project",
    "/api/costs/task",
    "/api/devices",
    "/api/events",
    "/api/folder",
    "/api/folder/commenter",
    "/api/folders",
    "/api/here",
    "/api/history",
    "/api/known",
    "/api/merge",
    "/api/models",
    "/api/notifications",
    "/api/outside",
    "/api/projects/:id",
    "/api/projects/:id/author",
    "/api/projects/:id/commenter",
    "/api/projects/:id/merged",
    "/api/projects/:id/pulls",
    "/api/projects/:id/start",
    "/api/projects/:id/tasks/:task",
    "/api/projects/:id/worktree",
    "/api/projects/:id/worktrees",
    "/api/quotas",
    "/api/refusals",
    "/api/relay",
    "/api/results",
    "/api/results/suspects",
    "/api/screenshots/:id",
    "/api/setup/:part",
    "/api/setup/export",
    "/api/snapshot",
    "/api/talk",
    "/api/talk/answers/:agent",
    "/api/task-lists",
    "/api/task-places",
    "/api/update",
    "/api/worktrees",
    "/api/worktrees/check",
    "/api/worktrees/run",
    "/api/worktrees/sizes",
  ],
  plans: [
    "/api/blocked",
    "/api/design-check",
    "/api/designs/:id",
    "/api/garden",
    "/api/garden/agent",
    "/api/lead",
    "/api/roadmaps/:id/prompts",
    "/api/snapshot",
    "/api/split",
    "/api/tools",
  ],
  agents: [
    "/api/accounts",
    "/api/bug-tests",
    "/api/comparison",
    "/api/fixes",
    "/api/harness/check",
    "/api/harness/plugins",
    "/api/needs",
    "/api/projects/:id",
    "/api/review",
    "/api/setups",
    "/api/snapshot",
    "/api/stacks",
    "/api/stand-ins",
    "/api/task-commands",
    "/api/work",
    "/api/work/:task",
    "/api/workflows/:id/findings",
  ],
  results: [
    "/api/compass",
    "/api/compass/agent",
    "/api/completions",
    "/api/judge",
    "/api/lesson",
    "/api/lessons/corrections",
    "/api/lessons/rules",
    "/api/lessons/team",
    "/api/own-bots",
    "/api/own-bots/skills",
    "/api/own-bots/try",
    "/api/snapshot",
  ],
};

// Opens each scene, then takes away each tool, source and table that its answers use. An
// answer that lacks something has to say why. Gives every route of Ducky.
export async function explains(
  t: TestContext,
  scenes: Record<string, (t: TestContext) => Promise<Scene>>,
  expected: readonly string[],
) {
  const asked = new Set<string>();
  let routes: Route[] = [];
  for (const [name, open] of Object.entries(scenes))
    await t.test(name, async (t) => {
      const scene = await open(t);
      const { services } = scene.w;
      const run = outside(scene.w);
      // What was used, and the one that fails now.
      const used = new Set<string>();
      let down: string | undefined;
      const use = (name: string) => {
        used.add(name);
        if (name === down) throw Error("private");
      };
      const { readMergeFacts, readPublished } = services;
      const watched = (): Services => ({
        ...services,
        ...sourcesOf(async (command, args, heard) => {
          use(commandName(command, args));
          return run(command, args, heard);
        }),
        async readMergeFacts(...about) {
          use("gh MergeFacts");
          return readMergeFacts(...about);
        },
        async readPublished(...about) {
          use("gh Published");
          return readPublished(...about);
        },
        orchestrators: services.orchestrators.map(
          (tool) =>
            new Proxy(tool, {
              get(_, key) {
                const part: unknown = Reflect.get(tool, key);
                if (typeof part !== "function") return part;
                return async (...args: unknown[]) => {
                  use(`${tool.id} ${String(key)}`);
                  return part.apply(tool, args);
                };
              },
            }),
        ),
      });
      // Each one starts without what another one read.
      async function start() {
        const place = folder("outage");
        cpSync(dirname(scene.w.dbPath), place, { recursive: true });
        const dbPath = join(place, basename(scene.w.dbPath));
        const ducky = createDucky({ ...watched(), dbPath }, phone);
        const { local, remote } = ducky;
        for (const server of [local, remote!]) {
          server.listen(0, "127.0.0.1");
          await once(server, "listening");
        }
        const get = async (path: string, headers = {}) => {
          const server = "host" in headers ? remote! : local;
          const { port } = server.address() as AddressInfo;
          // Not a kept connection: the server may have just closed it.
          const agent = false;
          const to = { port, host: "127.0.0.1", path, headers, agent };
          const sent = request(to);
          sent.end();
          const [response] = (await once(sent, "response")) as [
            IncomingMessage,
          ];
          const content = await buffer(response);
          const type = response.headers["content-type"];
          return {
            status: response.statusCode!,
            body: (type === "application/json"
              ? JSON.parse(String(content))
              : content.length) as unknown,
          };
        };
        return {
          ...{ dbPath, routes: ducky.routes, close: () => local.close() },
          // The requests at these places, in their order.
          async read(places = [...scene.asked.keys()]) {
            const answers = [];
            for (const i of places) {
              const [, path, headers] = scene.asked[i];
              answers.push({ i, ...(await get(path, headers)) });
            }
            return answers;
          },
        };
      }

      const works = await start();
      t.after(works.close);
      const before = await works.read();
      routes = works.routes;
      for (const [i, [route]] of scene.asked.entries()) {
        asked.add(route);
        const { body, status } = before[i];
        assert.equal(status, 200, `${route} ${JSON.stringify(body)}`);
      }
      const silent: string[] = [];
      const look = ({ i, body }: (typeof before)[number]) => {
        const known = new Set(reasonsIn(before[i].body));
        return {
          // The pages of the projects compare the pull requests and say why they cannot.
          // The tasks at work only show what was last found.
          gone: lost(before[i].body, body).filter(
            (part) =>
              scene.asked[i][1] !== "/api/snapshot" || part !== ".overlaps",
          ),
          isExplained: reasonsIn(body).some((reason) => !known.has(reason)),
        };
      };
      const compare = (name: string, after: typeof before) => {
        for (const answer of after) {
          const { gone, isExplained } = look(answer);
          if (answer.status === 200 && !gone.length) continue;
          if (!isExplained)
            silent.push(
              `${name} · ${scene.asked[answer.i][1]} · ${gone.join(" ")}`,
            );
        }
      };

      for (const name of [...used]) {
        down = name;
        const ducky = await start();
        compare(name, await ducky.read());
        ducky.close();
      }
      down = undefined;
      for (const file of [
        works.dbPath,
        works.dbPath.replace(".sqlite", "-screenshots.sqlite"),
      ]) {
        const db = new DatabaseSync(file);
        const tables = db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
          )
          .all()
          .map(({ name }) => String(name));
        // A request that misses nothing without several tables misses nothing without one
        // of them. The others are asked again with half of these tables, down to one.
        const hide = async (names: string[], places?: number[]) => {
          for (const name of names)
            db.exec(`ALTER TABLE ${name} RENAME TO away_${name}`);
          const after = await works.read(places);
          for (const name of names)
            db.exec(`ALTER TABLE away_${name} RENAME TO ${name}`);
          if (names.length === 1) return compare("table " + names[0], after);
          const again = after
            .filter((answer) => {
              const { gone, isExplained } = look(answer);
              return answer.status !== 200 || gone.length || isExplained;
            })
            .map(({ i }) => i);
          if (!again.length) return;
          const half = Math.ceil(names.length / 2);
          await hide(names.slice(0, half), again);
          await hide(names.slice(half), again);
        };
        // The other scenes have few requests, and gain nothing.
        const size = name === "inFinalCheck" ? 16 : 1;
        for (let from = 0; from < tables.length; from += size)
          await hide(tables.slice(from, from + size));
        db.close();
      }
      assert.deepEqual(silent, []);
    });
  assert.deepEqual([...asked].sort(), [...expected].sort());
  return routes;
}

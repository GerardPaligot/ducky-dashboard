// Times the answers about the work on an invented Ducky with a long history, and says the size
// of the overview. Everything is in memory or in a new temporary folder.
// `node --import tsx scripts/measure-state.ts [--history 5] [--save <folder>]`
// It also runs in a copy of an older commit, which has no such answers. `--save` keeps the
// answers for the page, for `measure-page.mjs`.
import { once } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { type AddressInfo } from "node:net";
import { loadavg } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { historyReads, historyWorld } from "../server/history.fixture.ts";
import { memory } from "../server/repositories.fixture.ts";
import { createDucky } from "../server/server.ts";
import { fakeServices } from "../server/services.fixture.ts";
import { createSources } from "../server/sources/sources.ts";
import { withPaths } from "../shared/history.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { folder } from "../testing/folder.ts";

const calls = 50;

const flag = (name: string) => {
  const found = process.argv.indexOf(name);
  return found < 0 ? undefined : process.argv[found + 1];
};
const history = Number(flag("--history") ?? 1);

const here = (path: string) => new URL("../" + path, import.meta.url);
const [rules] = ["shared/state/needs.ts", "browser/lib/needs.ts"].filter((f) =>
  existsSync(here(f)),
);
const { needs } = (await import(here(rules).href)) as {
  needs(data: Snapshot): { count: number };
};

const at = folder("measure");
const world = historyWorld(at, memory, { history });
const answer = historyReads(history);
const { local } = createDucky({
  ...fakeServices,
  ...createSources((command, args, heard) =>
    Promise.resolve(answer(command, args, heard)),
  ),
  ...{ dbPath: world.dbPath, home: at, shared: true },
  orchestrators: [world.tool()],
});
local.listen(0, "127.0.0.1");
await once(local, "listening");
const base = "http://127.0.0.1:" + (local.address() as AddressInfo).port;

async function get(path: string) {
  const start = performance.now();
  const response = await fetch(base + path);
  const text = await response.text();
  const time = performance.now() - start;
  if (!response.ok) throw Error(`${path} answers ${response.status}: ${text}`);
  return { text, time };
}

async function times(run: () => number | Promise<number>) {
  const all: number[] = [];
  for (let i = 0; i < calls; i++) all.push(await run());
  all.sort((a, b) => a - b);
  const [middle, last] = [all[calls >> 1], all[calls - 1]];
  return { median: +middle.toFixed(1), longest: +last.toFixed(1) };
}

const [{ id: project }] = world.projects;
const page = "/api/projects/" + project;
await get("/api/snapshot?now");
await get(page + "?now");
const [overview, listed] = [await get("/api/snapshot"), await get(page)];

const kept = JSON.parse(overview.text) as Snapshot & { refresh?: unknown };
const { csrf: _, refresh: __, ...only } = kept;
// The path of the folder has another length in each place.
const bytes = Buffer.byteLength(
  JSON.stringify(only).replaceAll(world.root, "/".padEnd(93, "x")),
);
const data = withPaths(kept);
const result: Record<string, unknown> = {
  ...{ history, load: +loadavg()[0].toFixed(1), overviewBytes: bytes },
  ...{ agents: data.agents.length, needsCount: needs(data).count },
  needsOnPageMs: await times(() => {
    const start = performance.now();
    needs(data);
    return performance.now() - start;
  }),
};

if (existsSync(here("server/state.ts"))) {
  const { projects } = JSON.parse((await get("/api/work")).text) as {
    projects: { id: string; tasks: { id: string }[] }[];
  };
  const [{ id }] = projects.find((p) => p.id === project)!.tasks;
  const task = `/api/work/${encodeURIComponent(id)}?project=${project}`;
  for (const [name, path] of Object.entries({
    ...{ needs: "/api/needs", work: "/api/work", task },
  }))
    result[name + "Ms"] = await times(async () => (await get(path)).time);
}
console.log(JSON.stringify(result));

const save = flag("--save");
if (save) {
  mkdirSync(save, { recursive: true });
  writeFileSync(join(save, "snapshot.json"), overview.text);
  writeFileSync(join(save, "project.json"), listed.text);
}
process.exit(0);

// Times refreshes of an invented Ducky with a long history, and says where the time goes.
// It uses real Git, a false agent tool and false task commands, all in a new temporary
// folder. `node --import tsx scripts/measure-refresh.ts [--history 2]`
import { realpathSync } from "node:fs";
import { homedir, loadavg } from "node:os";
import { join, sep } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { setTimeout as wait } from "node:timers/promises";
import { afterAnswer } from "../server/checks.ts";
import { createContext } from "../server/context.ts";
import { diskHere } from "../server/computers/disk.ts";
import { realGit } from "../server/git.ts";
import { historyReads, historyWorld } from "../server/history.fixture.ts";
import { realAuthor } from "../server/real-git.fixture.ts";
import { createSources } from "../server/sources/sources.ts";
import { folder } from "../testing/folder.ts";

const toolWait = 150;
const readWait = 500;
const rounds = 6;

const flag = (name: string, fallback: number) => {
  const found = process.argv.indexOf(name);
  return found < 0 ? fallback : Number(process.argv[found + 1]);
};
const history = flag("--history", 1);
// The clock of Ducky moves on between two refreshes, without a wait: by the pause of the
// page, or by more than the lists are kept, so that they are read again.
const pause = 14;
const stale = 61;
let ahead = 0;
const clock = Date.now;
Date.now = () => clock() + ahead;
const later = (seconds: number) => (ahead += seconds * 1000);

const at = realpathSync(folder("measure"));
const own = join(homedir(), ".ducky");
if (at === own || at.startsWith(own + sep))
  throw Error("The folder of the measurement cannot be in the data of Ducky.");
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";

type Part = { count: number; wall: number; open: number; since: number };
const parts = new Map<string, Part>();
// The time during which at least one call of a part ran.
async function timed<T>(name: string, run: () => Promise<T>) {
  const part = parts.get(name) ?? { count: 0, wall: 0, open: 0, since: 0 };
  parts.set(name, part);
  if (!part.open++) part.since = performance.now();
  part.count++;
  try {
    return await run();
  } finally {
    if (!--part.open) part.wall += performance.now() - part.since;
  }
}
const questions = new Map<string, number>();
const note = (question: string) =>
  questions.set(question, (questions.get(question) ?? 0) + 1);

const git = new Proxy(realGit, {
  get(target, key) {
    const value = Reflect.get(target, key);
    if (typeof value !== "function") return value;
    return (...args: unknown[]) => {
      const made: unknown = value.apply(target, args);
      if (!(made instanceof Promise)) return made;
      note("git " + String(key));
      return timed("Git", () => made);
    };
  },
});

const world = historyWorld(at, realAuthor, { history });
const answer = historyReads(history);
const sources = createSources((command, args, heard) => {
  const part = command === "gh" ? "GitHub" : "Asana";
  note(`${part} ${args.slice(0, 2).join(" ")}`);
  return timed(part, async () => {
    await wait(readWait);
    return answer(command, args, heard);
  });
});
const tool = world.tool((args) => {
  note("tool " + args.join(" "));
  return timed("agent tools", () => wait(toolWait));
});
// The time to read the workflows and their launches, which blocks the server.
let reading = 0;
let inRead = false;
function measured<S extends object>(store: S, ...names: (keyof S)[]) {
  for (const name of names) {
    const read = (store[name] as (...args: unknown[]) => unknown).bind(store);
    store[name] = ((...args: unknown[]) => {
      if (inRead) return read(...args);
      inRead = true;
      const started = performance.now();
      try {
        return read(...args);
      } finally {
        reading += performance.now() - started;
        inRead = false;
      }
    }) as S[keyof S];
  }
}
const context = () =>
  createContext({
    ...sources,
    ...{ disk: diskHere, git, shared: true, dbPath: world.dbPath, home: at },
    orchestrators: [tool],
    sendPush: async () => true,
    openFolder: async () => {},
  });
const open = () => {
  const made = context();
  measured(made.workflows, "runs", "checked");
  measured(made.projects, "assignments", "allAssignments", "assignment");
  return made;
};
let ducky = open();

const loop = monitorEventLoopDelay({ resolution: 5 });
async function round(run: () => Promise<{ value: unknown }>) {
  parts.clear();
  questions.clear();
  reading = 0;
  loop.reset();
  loop.enable();
  const cpu = process.cpuUsage();
  const started = performance.now();
  const { value } = await run();
  const total = performance.now() - started;
  loop.disable();
  const used = process.cpuUsage(cpu);
  const wall = (name: string) => parts.get(name)?.wall ?? 0;
  return {
    value,
    times: {
      total,
      "agent tools": wall("agent tools"),
      Git: wall("Git"),
      GitHub: wall("GitHub"),
      Asana: wall("Asana"),
      "workflows and launches": reading,
      "processor time": (used.user + used.system) / 1000,
      "longest block": loop.max / 1e6,
    },
    counts: [...questions].sort(([a], [b]) => a.localeCompare(b)),
  };
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const show = () => ducky.overview.show(true);
const first = await round(show);
console.log(
  `history ${history}, load ${loadavg()
    .map((n) => n.toFixed(1))
    .join(" ")}, waits: tool ${toolWait} ms, task commands ${readWait} ms`,
);
console.log(`first refresh ${Math.round(first.times.total)} ms`);
let done: Awaited<ReturnType<typeof round>>[] = [];
async function series(title: string, seconds: number) {
  done = [];
  for (let i = 0; i < rounds; i++) {
    later(seconds);
    done.push(await round(show));
  }
  console.log(`${title}, median of ${rounds} (range):`);
  for (const name of Object.keys(first.times) as (keyof typeof first.times)[]) {
    const values = done.map((d) => d.times[name]);
    console.log(
      `  ${name}: ${Math.round(median(values))} ms (${Math.round(Math.min(...values))}-${Math.round(Math.max(...values))})`,
    );
  }
  console.log(
    "  commands of the last one:",
    done
      .at(-1)!
      .counts.map(([name, count]) => `${count}× ${name}`)
      .join(", ") || "none",
  );
}
await series("refresh with new lists", stale);
await series("refresh without news", pause);

// What a page gets, so that the size is the one that goes to it.
const data = done.at(-1)!.value as Record<string, unknown>;
const page = await (async () => {
  const { forOverview } = await import("../shared/history.ts").catch(() => ({
    forOverview: undefined,
  }));
  return (forOverview ? forOverview(data as never) : data) as object;
})();
const bytes = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value) ?? "");
console.log(
  `overview ${bytes(page)} bytes; largest:`,
  Object.entries(page)
    .map(([name, value]) => [name, bytes(value)] as const)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 6)
    .map(([name, size]) => `${name} ${size}`)
    .join(", "),
);
const errors = (data as { errors?: object }).errors ?? {};
console.log(
  "errors:",
  Object.values(errors).filter(Boolean).join(" | ") || "none",
);
console.log(
  "agents",
  (data.agents as unknown[]).length,
  "launches",
  (data.assignments as unknown[]).length,
  "workflows",
  (data.workflows as { runs: unknown[] }).runs.length,
  "tasks",
  (data.tasks as unknown[]).length,
);

// A page asks for a project and for the overview at once.
const projects = await round(async () => {
  const ids = world.projects.map((p) => p.id);
  await Promise.all([
    show(),
    ...ids.map((id) => ducky.projectView(id).show(true)),
  ]);
  return { value: undefined };
});
console.log(
  `overview and ${world.projects.length} project pages: ${Math.round(projects.times.total)} ms, inventories: ${projects.counts
    .filter(([name]) => name.startsWith("tool "))
    .map(([name, count]) => `${count}× ${name.slice(5)}`)
    .join(", ")}`,
);

// The next answer after an action on one project.
const acted: number[] = [];
for (let i = 0; i < 3; i++) {
  ducky.changed({ kind: "projects", ids: [world.projects[i].id] });
  acted.push((await round(show)).times.total);
  await wait(2000);
}
console.log(
  `answer after an action: ${Math.round(median(acted))} ms (${acted.map((n) => Math.round(n)).join(", ")})`,
);

// The next answer after a merge, as the route of a merge leaves Ducky. It is asked as a
// page asks it, so it does not wait for the full refresh.
const merges: Awaited<ReturnType<typeof round>>[] = [];
let stillShown = 0;
for (let i = 0; i < 3; i++) {
  // All that the last change asked for is read.
  await ducky.overview.next();
  const { value } = await ducky.overview.show(true);
  const pr = value.prs.find((p) => p.url.includes(`/app${i}/`))!;
  ducky.services.settleMerge(
    pr.url,
    pr.taskId ? [{ id: pr.taskId, open: true }] : [],
  );
  ducky.changed(
    ducky.touchOf({ path: "/api/merge" }, { value: { url: pr.url } }),
  );
  ducky.worktreeCheck.changed(afterAnswer);
  const after = await round(() => ducky.overview.show());
  merges.push(after);
  const { prs } = after.value as typeof value;
  if (prs.some((p) => p.url === pr.url)) stillShown++;
  await wait(2000);
}
const mergeTimes = merges.map((m) => m.times.total);
console.log(
  `answer after a merge: ${Math.round(median(mergeTimes))} ms (${mergeTimes.map((n) => Math.round(n)).join(", ")}), merged pull request still shown: ${stillShown}`,
);
console.log(
  "  commands of the last one:",
  merges
    .at(-1)!
    .counts.map(([name, count]) => `${count}× ${name}`)
    .join(", "),
);

// An answer that is ready, asked while a refresh runs.
let running = true;
const probes: number[] = [];
const refreshing = ducky.overview.show(true).then(() => (running = false));
while (running) {
  const asked = performance.now();
  await wait(50);
  await ducky.overview.show();
  probes.push(performance.now() - asked - 50);
}
await refreshing;
console.log(
  `ready answer during a refresh: longest ${Math.round(Math.max(...probes))} ms of ${probes.length}`,
);

// The first page after a restart.
ducky.close();
ducky = open();
const restarted = await round(() => ducky.overview.show());
console.log(
  `first page after a restart: ${Math.round(restarted.times.total)} ms`,
);

ducky.close();
process.exit(0);

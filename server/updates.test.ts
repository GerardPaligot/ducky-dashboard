import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { mainAnswer } from "./fixture.ts";
import { enable } from "./prepared.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { updateStatus } from "../shared/schema/updates.ts";
import { createDucky } from "./server.ts";
import { type Services } from "./services.ts";
import { branch, refused, sha } from "../services/github/health.fixture.ts";
import { readMain } from "../services/github/main.ts";
import { repositoryOf } from "../services/github/github.fixture.ts";
import { type Level } from "./sources/pace.ts";
import { backUp, releaseCopy } from "./storage/backups.ts";
import { gitId, lockReleases, writeProgress } from "./storage/release.ts";
import { openSettings } from "./storage/settings.ts";
import { openUpdates, startJob, startPreparation } from "./updates.ts";

const id = (digit: string) => digit.repeat(40);
const [live, older] = [id("a"), id("b")];
const own = "example/ducky";

// A live release in a scratch folder, a GitHub and a job that only records.
async function world(t: TestContext, launch?: () => Promise<unknown>) {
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
      readSources: async () => ({ tasks: [], prs: [], issues: [], errors: {} }),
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
    refuse: (value: boolean) => (refuse = value),
  };
}

test("An update lists the pull requests between the live version and the offer", async (t) => {
  const f = await world(t);
  f.publish(
    { oid: id("5"), state: "PENDING", pr: "Too new" },
    { oid: id("4"), state: "SUCCESS", pr: "Second" },
    { oid: id("3"), state: "FAILURE", pr: "First" },
    { oid: id("2"), state: "SUCCESS", title: "Pushed without a review" },
    { oid: live, state: "SUCCESS", pr: "Already live" },
    { oid: id("1"), state: "SUCCESS", pr: "Old" },
  );
  const { offer, held, live: shown, previous } = await f.status();
  assert.equal(shown.commit, live);
  assert.equal(shown.date, "2026-01-01T00:00:00Z");
  assert.deepEqual(previous, { commit: older });
  assert.equal(offer?.commit, id("4"));
  assert.deepEqual(
    offer?.changes.map((c) => c.title),
    ["Second", "First", "Pushed without a review"],
  );
  assert.equal(offer?.gateway, false);
  assert.equal(offer?.gatewayCommands, undefined);
  assert.equal(offer?.commands, undefined);
  assert.deepEqual(held, { commit: id("5"), ci: "pending" });
});

test("With few points left, a page shows the last updates, and a click still reads", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 2) });
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  // The first answer is never missing.
  f.level("reserve");
  assert.equal((await f.status()).offer?.commit, id("4"));
  f.publish({ oid: id("5"), state: "SUCCESS" }, { oid: live });
  t.mock.timers.tick(600_000);
  assert.equal((await f.status()).offer?.commit, id("4"));
  const old = { type: "update", commit: id("4") };
  assert.equal((await f.post("/api/update", old)).status, 409);
  assert.deepEqual(f.started, []);
  t.mock.timers.tick(600_000);
  f.publish({ oid: id("6"), state: "SUCCESS" }, { oid: live });
  f.level("saving");
  assert.equal((await f.status()).offer?.commit, id("6"));
});

test("A commit of a merged branch is never offered", async (t) => {
  const f = await world(t);
  f.publish(
    { oid: id("4"), state: "FAILURE", parent: live },
    { oid: id("3"), state: "SUCCESS" },
    { oid: live, state: "SUCCESS" },
  );
  const { offer, held } = await f.status();
  assert.equal(offer, undefined);
  assert.deepEqual(held, { commit: id("4"), ci: "failed" });
});

test("A commit that GitHub never tested did not fail", async (t) => {
  const f = await world(t);
  const oid = sha("4");
  f.publish({ oid, state: "FAILURE" }, { oid: live });
  f.checks([{ id: "4", at: 30, checks: [refused("No minutes left.")] }]);
  assert.deepEqual((await f.status()).held, { commit: oid, ci: "none" });
});

test("A commit without a CI result is not offered", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4") }, { oid: live });
  const { offer, held } = await f.status();
  assert.equal(offer, undefined);
  assert.deepEqual(held, { commit: id("4"), ci: "none" });
});

test("A version that only this Mac has is not replaced by an older one", async (t) => {
  const f = await world(t);
  writeFileSync(
    join(f.folder, "releases", live, "release.json"),
    '{"date":"2026-01-03T00:00:00Z"}',
  );
  f.publish(
    { oid: id("4"), state: "SUCCESS", pr: "Newer" },
    { oid: id("3"), state: "SUCCESS", pr: "Older" },
  );
  const { offer } = await f.status();
  assert.deepEqual(
    offer?.changes.map((c) => c.title),
    ["Newer"],
  );
  const g = await world(t);
  writeFileSync(
    join(g.folder, "releases", live, "release.json"),
    '{"date":"2026-02-01T00:00:00Z"}',
  );
  g.publish({ oid: id("4"), state: "SUCCESS" });
  assert.equal((await g.status()).offer, undefined);
});

test("Without GitHub, Ducky says that it cannot check and can still go back", async (t) => {
  const f = await world(t);
  f.silence();
  const { problem, offer, previous } = await f.status();
  assert.match(problem!, /cannot check for updates/);
  assert.equal(offer, undefined);
  assert.equal(previous?.commit, older);
  const back = { type: "rollback", commit: older };
  assert.equal((await f.post("/api/update", back)).status, 200);
  assert.deepEqual(f.started[0].slice(1), ["rollback", older]);
});

test("The page can only ask for the offer or the previous version, once", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  const ask = (type: string, commit: string) =>
    f.post("/api/update", { type, commit });
  assert.equal((await ask("update", id("9"))).status, 409);
  assert.equal((await ask("update", older)).status, 409);
  assert.equal((await ask("rollback", id("4"))).status, 409);
  assert.equal((await ask("update", "main")).status, 400);
  assert.deepEqual(f.started, []);
  const both = await Promise.all([
    ask("update", id("4")),
    ask("update", id("4")),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await ask("rollback", older)).status, 409);
  assert.equal(f.started.length, 1);
  assert.deepEqual(f.started[0], [
    join(f.folder, "releases", live, "deploy/release.mjs"),
    ...["update", id("4"), "2026-01-03T10:00:00Z", own],
  ]);
  assert.equal((await f.status()).run?.step, "start");
});

test("A change of the macOS services gives commands instead", async (t) => {
  const f = await world(t);
  f.publish(
    { oid: id("4"), state: "SUCCESS", services: id("8"), gateway: id("9") },
    { oid: live },
  );
  const { offer } = await f.status();
  assert.equal(offer?.gateway, true);
  const refresh = "git switch main && git pull && npm ci";
  // Without values, because the setup knows those of today.
  assert.deepEqual(offer!.commands, [
    ...[refresh, "npm run remote:setup", "npm run release"],
  ]);
  assert.deepEqual(offer!.gatewayCommands, [
    ...[refresh, "npm run remote:setup -- gateway"],
  ]);
  assert.deepEqual(f.prepared, []);
  const refused = await f.post("/api/update", {
    type: "update",
    commit: id("4"),
  });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /macOS services/);
  assert.deepEqual(f.started, []);
  // The setup of that version ran, while the live release stayed.
  writeFileSync(join(f.folder, "services"), id("8"));
  assert.equal((await f.status()).offer?.commands, undefined);
});

test("A rollback says when the macOS services are from another version", async (t) => {
  const f = await world(t);
  const deploy = join(f.folder, "releases", older, "deploy");
  mkdirSync(deploy);
  writeFileSync(join(deploy, "mac-services.mjs"), "services");
  assert.equal((await f.status()).previous?.services, undefined);
  writeFileSync(join(deploy, "mac-services.mjs"), "older services");
  assert.equal((await f.status()).previous?.services, true);
});

test("An update that macOS does not start is a failure, and can be tried again", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  const ask = () => f.post("/api/update", { type: "update", commit: id("4") });
  f.refuse(true);
  const refused = await ask();
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /macOS did not start the update/);
  const { run } = await f.status();
  assert.equal(run?.step, "failed");
  assert.equal(run?.active, false);
  assert.equal(run?.message, refused.body.error);
  assert.equal(run?.during, "start");
  f.refuse(false);
  assert.equal((await ask()).status, 200);
});

const ask = (type: string, commit: string) =>
  ["/api/update", { type, commit }] as const;

test("Ducky prepares the offer once, and then says that it is ready", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  const first = await f.status();
  assert.equal(first.preparing, true);
  assert.equal(first.offer?.ready, undefined);
  assert.equal((await f.status()).preparing, true);
  assert.deepEqual(f.prepared, [
    [
      join(f.folder, "releases", live, "deploy/release.mjs"),
      ...["prepare", id("4"), "2026-01-03T10:00:00Z", own],
    ],
  ]);
  f.end(true);
  for (const { status } of [f, await f.serve()]) {
    const { offer, preparing } = await status();
    assert.deepEqual([offer?.ready, preparing], [true, undefined]);
  }
  assert.equal(f.prepared.length, 1);
});

test("A click uses the preparation that runs, and starts none", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  assert.equal((await f.post(...ask("update", id("4")))).status, 200);
  assert.deepEqual(f.commits(), { prepared: [], stopped: [] });

  // A return to the previous version does not wait for it.
  for (const [type, commit, waits] of [
    ["update", id("4"), true],
    ["rollback", older, undefined],
  ] as const) {
    const g = await world(t);
    g.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
    await g.status();
    assert.equal((await g.post(...ask(type, commit))).status, 200);
    const { run, preparing } = await g.status();
    assert.deepEqual([run?.active, preparing], [true, waits]);
    assert.deepEqual(g.commits(), { prepared: [id("4")], stopped: [] });
  }
});

test("A preparation that fails is not a failed update, and only a click tries again", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  await f.status();
  f.end(false);
  for (const { status } of [f, await f.serve()]) {
    const { run, offer, preparing } = await status();
    assert.deepEqual([run, preparing], [undefined, undefined]);
    assert.equal(offer?.commit, id("4"));
    assert.equal(offer?.ready, undefined);
  }
  assert.equal(f.prepared.length, 1);
  assert.equal((await f.post(...ask("update", id("4")))).status, 200);
  assert.equal(f.started.length, 1);
});

test("A newer version stops the preparation of the older one", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 2) });
  const f = await world(t);
  const publish = (digit: string) => {
    f.publish({ oid: id(digit), state: "SUCCESS" }, { oid: live });
    t.mock.timers.tick(600_000);
  };
  publish("4");
  await f.status();
  publish("5");
  assert.equal((await f.status()).preparing, true);
  assert.deepEqual(f.commits(), {
    prepared: [id("4"), id("5")],
    stopped: [id("4")],
  });
  // Ducky stopped the first one, so it did not fail.
  publish("4");
  assert.equal((await f.status()).preparing, true);
  assert.equal(f.prepared.length, 3);
  // The click is the first to see the newer version.
  publish("6");
  assert.equal((await f.post(...ask("update", id("6")))).status, 200);
  assert.deepEqual(f.commits().stopped, [id("4"), id("5"), id("4")]);
  assert.equal((await f.status()).preparing, undefined);
  assert.equal(f.prepared.length, 3);
});

test("Ducky prepares nothing with few points, during a release or after a failed update", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  f.level("saving");
  await f.status();
  f.level("normal");
  writeProgress(f.folder, id("4"), "failed", {
    message: "It does not answer.",
  });
  await f.status();
  writeProgress(f.folder, older, "failed", { message: "It does not answer." });
  assert.deepEqual(f.prepared, []);
  assert.equal((await f.status()).preparing, true);

  // A release from the terminal starts while Ducky reads GitHub.
  const g = await world(t);
  g.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  let lock: ReturnType<typeof lockReleases>;
  g.duringRead(() => {
    lock ??= lockReleases(g.folder);
    writeProgress(g.folder, id("4"), "download");
  });
  await g.status();
  assert.deepEqual(g.prepared, []);
  lock!.close();
});

test("A preparation that found another release starts again later", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  const { status } = openUpdates(f.options)!;
  await status();
  f.end(true, false);
  await status();
  await status();
  assert.equal(f.prepared.length, 2);
});

const fork = "sample/ducky";
const follow = (repository: string | null) =>
  ["/api/update/repository", { repository }] as const;

test("Every answer says where the updates come from", async (t) => {
  const f = await world(t);
  f.publish({ oid: live, state: "SUCCESS" });
  // A version from before `release.json` had it.
  const first = await f.status();
  assert.deepEqual([first.repository, first.other], [own, undefined]);
  f.silence();
  const g = await world(t);
  g.silence();
  const failed = await g.status();
  assert.ok(failed.problem);
  assert.equal(failed.repository, own);
  const lock = lockReleases(g.folder);
  writeProgress(g.folder, id("4"), "check");
  const { repository, run } = await g.status();
  assert.deepEqual([repository, run?.active], [own, true]);
  lock?.close();
  // Nothing says where a commit of this Mac comes from.
  rmSync(join(g.folder, "releases", live, "package.json"));
  assert.equal((await g.status()).other, undefined);
});

test("A repository with common commits offers only the newer ones", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  assert.equal((await f.status()).preparing, true);
  f.publishIn(
    fork,
    { oid: id("6"), state: "SUCCESS", pr: "New there" },
    { oid: live, state: "SUCCESS", pr: "Already live" },
  );
  assert.equal((await f.post(...follow(fork))).status, 200);
  assert.deepEqual(f.settings.read(), { updates: { repository: fork } });
  assert.deepEqual(f.commits().stopped, [id("4")]);
  // Also for the next start of Ducky.
  for (const { status } of [f, await f.serve()]) {
    const { offer, other, preparing, repository } = await status();
    assert.deepEqual([repository, other], [fork, true]);
    assert.equal(offer?.commit, id("6"));
    assert.deepEqual(
      offer.changes.map((c) => c.title),
      ["New there"],
    );
    // The preparation would already run its code.
    assert.equal(preparing, undefined);
  }
  assert.deepEqual(f.commits().prepared, [id("4")]);
  assert.deepEqual(f.started, []);
  f.publishIn(fork, { oid: live, state: "SUCCESS" });
  await f.post(...follow(fork));
  const same = await f.status();
  assert.deepEqual([same.offer, same.held], [undefined, undefined]);
});

test("A repository without a common commit offers its latest version, whatever its date", async (t) => {
  const f = await world(t);
  writeFileSync(
    join(f.folder, "releases", live, "release.json"),
    '{"date":"2026-06-01T00:00:00Z"}',
  );
  f.publishIn(
    fork,
    { oid: id("7"), state: "PENDING", pr: "Third" },
    { oid: id("6"), state: "SUCCESS", pr: "Second" },
    { oid: id("5"), state: "SUCCESS", pr: "First" },
  );
  await f.post(...follow(fork));
  const { held, offer } = await f.status();
  assert.deepEqual([offer?.commit, offer?.changes], [id("6"), []]);
  assert.deepEqual(held, { commit: id("7"), ci: "pending" });

  // Once it is live, its next versions are ordinary ones.
  f.comesFrom("Sample/Ducky");
  f.publishIn(
    fork,
    { oid: id("6"), state: "SUCCESS", pr: "Second" },
    { oid: live, state: "SUCCESS", pr: "First" },
  );
  await f.post(...follow(fork));
  const next = await f.status();
  assert.deepEqual([next.other, next.preparing], [undefined, true]);
  assert.equal(f.prepared.at(-1)!.at(-1), fork);
  assert.equal(next.offer?.changes.length, 1);
});

test("The first version from another repository needs its name", async (t) => {
  const f = await world(t);
  f.publishIn(fork, { oid: id("6"), state: "SUCCESS" });
  await f.post(...follow(fork));
  const update = (repository?: string) =>
    f.post("/api/update", { type: "update", commit: id("6"), repository });
  for (const name of [undefined, own]) {
    const refused = await update(name);
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /^Confirm the repository/);
  }
  assert.equal(f.started.length, 0);
  // A return brings nothing from there, so it needs no name.
  const h = await world(t);
  h.publishIn(fork, { oid: id("6"), state: "SUCCESS" });
  await h.post(...follow(fork));
  assert.equal((await h.status()).other, true);
  assert.equal((await h.post(...ask("rollback", older))).status, 200);

  assert.equal((await update(fork)).status, 200);
  assert.deepEqual(f.started[0].slice(1), [
    ...["update", id("6"), "2026-01-02T10:00:00Z", fork],
  ]);

  // A page that shows another repository than the one of now.
  const g = await world(t);
  g.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  const wrong = { type: "update", commit: id("4"), repository: fork };
  assert.equal((await g.post("/api/update", wrong)).status, 409);
  const back = { type: "rollback", commit: older };
  assert.equal((await g.post("/api/update", back)).status, 200);
});

test("A repository that Ducky cannot read changes nothing", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  await f.status();
  const refused = await f.post(...follow(fork));
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /^Ducky cannot read sample\/ducky\./);
  assert.equal(existsSync(join(f.folder, "settings.json")), false);
  const { offer, preparing, repository } = await f.status();
  assert.deepEqual([repository, offer?.commit], [own, id("4")]);
  assert.equal(preparing, true);
  assert.deepEqual(f.commits().stopped, []);
  for (const wrong of ["ducky", "../ducky", "sample/..", "a b/c", ""])
    assert.equal((await f.post(...follow(wrong))).status, 400, wrong);
});

test("A repository without a passed CI offers nothing", async (t) => {
  const f = await world(t);
  f.publishIn(fork, { oid: id("6"), state: "FAILURE" }, { oid: id("5") });
  assert.equal((await f.post(...follow(fork))).status, 200);
  const { held, live: shown, offer } = await f.status();
  assert.deepEqual([shown.commit, offer], [live, undefined]);
  assert.deepEqual(held, { commit: id("6"), ci: "failed" });
});

test("The default repository leaves the settings", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  f.publishIn(fork, { oid: id("6"), state: "SUCCESS" });
  f.settings.change(() => ({ later: true }));
  for (const back of [null, "Example/Ducky"]) {
    await f.post(...follow(fork));
    assert.equal((await f.status()).offer?.commit, id("6"));
    assert.equal((await f.post(...follow(back))).status, 200);
    assert.deepEqual(f.settings.read(), { later: true });
    const { offer, other, repository } = await f.status();
    assert.deepEqual([repository, other], [own, undefined]);
    assert.equal(offer?.commit, id("4"));
  }
});

test("A change in the settings by hand counts at once", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  f.publishIn(fork, { oid: id("6"), state: "SUCCESS" });
  assert.equal((await f.status()).offer?.commit, id("4"));
  f.settings.change(() => ({ updates: { repository: fork } }));
  const { offer, repository } = await f.status();
  assert.deepEqual([repository, offer?.commit], [fork, id("6")]);
});

test("The repository cannot change during an update", async (t) => {
  const f = await world(t);
  f.publishIn(fork, { oid: id("6"), state: "SUCCESS" });
  const lock = lockReleases(f.folder);
  writeProgress(f.folder, id("4"), "check");
  const refused = await f.post(...follow(fork));
  assert.match(refused.body.error, /already running/);
  writeProgress(f.folder, id("4"), "done");
  // One that starts while Ducky reads the other repository.
  f.duringRead(() => writeProgress(f.folder, id("4"), "check"));
  assert.match((await f.post(...follow(fork))).body.error, /already running/);
  lock?.close();
  assert.deepEqual(f.settings.read(), {});
});

test("An answer that still runs prepares nothing from the repository of before", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  f.publishIn(fork, { oid: id("6"), state: "SUCCESS" });
  const updates = openUpdates(f.options)!;
  const [before] = await Promise.all([updates.status(), updates.follow(fork)]);
  assert.equal(before.repository, own);
  assert.equal((await updates.status()).repository, fork);
  await new Promise((done) => setTimeout(done, 10));
  assert.deepEqual(
    f.commits().prepared.length,
    f.commits().stopped.length,
    "A preparation of the old repository goes on",
  );
});

test("Settings that Ducky cannot read stop the updates, and not a return", async (t) => {
  const f = await world(t);
  f.publish({ oid: id("4"), state: "SUCCESS" }, { oid: live });
  writeFileSync(join(f.folder, "settings.json"), "{");
  const { offer, previous, problem } = await f.status();
  assert.match(problem!, /cannot read settings\.json/);
  assert.deepEqual([offer, previous?.commit], [undefined, older]);
  const refused = await f.post(...follow(null));
  assert.match(refused.body.error, /cannot read settings\.json/);
  assert.equal((await f.post(...ask("rollback", older))).status, 200);
});

test("The commands for the macOS services name a repository that the folder may not have", async (t) => {
  const f = await world(t);
  const changed = {
    ...{ oid: id("6"), state: "SUCCESS", services: id("8") },
    gateway: id("9"),
  };
  f.publish(changed, { oid: live });
  assert.equal(
    (await f.status()).offer!.commands![0],
    "git switch main && git pull && npm ci",
  );
  f.publishIn(fork, changed);
  // Also after its first version.
  for (const from of [own, fork]) {
    f.comesFrom(from);
    await f.post(...follow(fork));
    const { commands, gatewayCommands } = (await f.status()).offer!;
    const [first, , last] = commands!;
    assert.equal(gatewayCommands![0], first);
    assert.match(
      first,
      /^git fetch https:\/\/sample\.test\/sample\/ducky\.git /,
    );
    assert.equal(last, "npm run release -- latest sample/ducky");
  }
});

test("A stopped preparation takes with it what it started", async () => {
  const home = folder("preparation");
  const script = (name: string, text: string) => {
    writeFileSync(join(home, name), text);
    return startPreparation(home, [join(home, name)]);
  };
  assert.equal(await script("works.cjs", "").ended, true);
  const failed = script("fails.cjs", "process.exit(1)");
  assert.equal(await failed.ended, false);
  failed.stop();
  assert.equal(await startPreparation(join(home, "gone"), []).ended, false);

  const pid = join(home, "pid");
  const slow = script(
    "slow.cjs",
    `const { pid } = require("node:child_process").spawn("sleep", ["300"]);
require("node:fs").writeFileSync("pid.new", String(pid));
require("node:fs").renameSync("pid.new", "pid");`,
  );
  while (!existsSync(pid)) await new Promise((done) => setTimeout(done, 10));
  slow.stop();
  assert.equal(await slow.ended, false);
  const runs = () => {
    try {
      return process.kill(Number(readFileSync(pid, "utf8")), 0);
    } catch {
      return false;
    }
  };
  const end = Date.now() + 30_000;
  while (runs() && Date.now() < end)
    await new Promise((done) => setTimeout(done, 10));
  assert.equal(runs(), false);
});

const skip = process.platform !== "darwin" && "plutil exists only on macOS";
test("macOS gets one job, and none that it refused", { skip }, async (t) => {
  const home = folder("job");
  const { HOME, PATH } = process.env;
  t.after(() => {
    Object.assign(process.env, { HOME, PATH });
    rmSync(home, { recursive: true });
  });
  // A launchctl that knows if the job is loaded, and refuses a second one.
  const job = join(home, "loaded");
  const refusing = join(home, "refusing");
  writeFileSync(
    join(home, "launchctl"),
    `#!/bin/sh
case $1 in
  print) [ -f "${job}" ] ;;
  bootout) rm "${job}" ;;
  bootstrap) [ ! -f "${job}" ] && [ ! -f "${refusing}" ] && cp "$3" "${job}" ;;
esac
`,
    { mode: 0o755 },
  );
  Object.assign(process.env, { HOME: home, PATH: home + ":" + PATH });
  const loaded = () =>
    JSON.parse(
      execFileSync("plutil", ["-convert", "json", "-o", "-", job], {
        encoding: "utf8",
      }),
    );
  const plist = join(home, "Library/LaunchAgents/local.ducky.update.plist");
  const log = join(home, "update.log");
  const output = join(home, "update-output.log");
  for (const file of [log, output]) writeFileSync(file, "from the last update");
  await startJob(home, ["release.mjs", "update", "one"]);
  assert.equal(readFileSync(log, "utf8"), "from the last update");
  assert.equal(existsSync(output), false);
  // The job of the last update stays loaded after it ends.
  await startJob(home, ["release.mjs", "update", "two"]);
  const { ProgramArguments, RunAtLoad, EnvironmentVariables, ...others } =
    loaded();
  assert.deepEqual(
    [others.StandardOutPath, others.StandardErrorPath],
    [output, output],
  );
  assert.deepEqual(ProgramArguments, [
    process.execPath,
    ...["release.mjs", "update", "two"],
  ]);
  assert.equal(RunAtLoad, true);
  assert.equal(EnvironmentVariables.HOME, home);
  assert.equal(existsSync(plist), true);
  writeFileSync(refusing, "");
  await assert.rejects(startJob(home, ["release.mjs", "update", "three"]));
  assert.equal(existsSync(plist), false);
});

test("A restart waits for a launch and refuses the next one", async (t) => {
  let finish = () => {};
  const slow = new Promise<void>((resolve) => (finish = resolve));
  let waiting = false;
  let waited = false;
  const f = await world(t, async () => {
    waited = waiting;
    if (waiting) await slow;
  });
  await f.post("/api/action", {});
  waiting = true;
  const launched = f.post("/api/launch", {});
  while (!waited) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal((await f.status()).sending, 1);
  const lock = lockReleases(f.folder);
  writeProgress(f.folder, id("4"), "check");
  assert.equal((await f.status()).run?.active, true);
  assert.equal((await f.post("/api/action", {})).status, 400);
  writeProgress(f.folder, id("4"), "restart");
  const refused = await f.post("/api/action", {});
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /restarting/);
  assert.equal((await f.status()).sending, 1);
  finish();
  await launched;
  assert.equal((await f.status()).sending, 0);
  // The job stopped without an answer, so Ducky accepts work again.
  lock?.close();
  const { run } = await f.status();
  assert.equal(run?.step, "failed");
  assert.match(run!.message!, /stopped before the end/);
  assert.equal(run?.during, "restart");
  assert.equal((await f.post("/api/action", {})).status, 400);
});

test("A rollback says when the database copy may be needed", async (t) => {
  const f = await world(t);
  const db = new DatabaseSync(f.dbPath);
  db.exec("CREATE TABLE note (value TEXT)");
  backUp(f.dbPath, releaseCopy(older));
  db.exec("INSERT INTO note VALUES ('new')");
  assert.equal((await f.status()).previous?.restores, undefined);
  db.exec("ALTER TABLE note ADD COLUMN author TEXT");
  db.close();
  assert.match((await f.status()).previous!.restores!, /^\d{4}-/);
});

test("A server that is not the live release offers nothing", async (t) => {
  const f = await world(t);
  assert.equal(openUpdates({ ...f.options, app: folder("other") }), undefined);
});

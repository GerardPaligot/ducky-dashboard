// The update from the last version with one service, 76552e85, to this one, and the return. Both
// are whole versions, already built. `linux-real.ts` runs it with the real systemd.
import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ownRepository } from "../services/github/main.ts";
import { gitId } from "../server/storage/release.ts";
import { until } from "./release.fixture.ts";
import { type pretend } from "./setup.fixture.ts";

type Computer = Awaited<ReturnType<typeof pretend>>;

// Any two names, because nothing asks GitHub here.
const [one, two] = ["1", "2"].map((n) => n.repeat(40));
const both = ["local.ducky.dashboard", "local.ducky.server"];

// A version as an update leaves it. The packages are those of the checkout.
function place(from: string, to: string, packages: string) {
  mkdirSync(join(to, ".."), { recursive: true });
  cpSync(from, to, {
    recursive: true,
    filter: (path) => !/\/(node_modules|\.git)$/.test(path),
  });
  symlinkSync(packages, join(to, "node_modules"));
}

export async function acrossVersions(
  f: Computer,
  given: { old: string; now: string; packages: string },
  // The services that the system knows.
  loaded: () => Promise<string[]> | string[] = f.loaded,
) {
  const release = (commit: string) => join(f.live, "releases", commit);
  const page = (folder: string) =>
    readFileSync(join(folder, "dist/index.html"), "utf8");
  const terminal = () =>
    new Promise<string>((resolve) =>
      execFile(
        join(f.home, ".local/bin/ducky"),
        ["status", "--all"],
        { env: { HOME: f.home, PATH: "/usr/bin:/bin" } },
        (error, out, err) => resolve(out + err || String(error)),
      ),
    );
  // The service writes its command just after its start.
  const hasCommand = async () => {
    const end = Date.now() + 30_000;
    let said = "";
    while (
      !/no project yet|Nothing needs you/.test((said = await terminal()))
    ) {
      assert.ok(Date.now() < end, "The command said: " + said);
      await new Promise((done) => setTimeout(done, 200));
    }
  };
  const isBoth = async () => {
    const names = (await loaded()).filter((name) => both.includes(name));
    return names.length === both.length;
  };
  const run = async (script: string, ...args: string[]) => {
    const { ok, text } = await f.start(script, args).done;
    assert.ok(ok, text);
  };
  const answers = async () => {
    const url = `http://127.0.0.1:${f.env.DUCKY_PORT}/api/update`;
    return (await fetch(url)).status;
  };
  const notes = () => {
    const db = new DatabaseSync(join(f.live, "projects.sqlite"));
    try {
      return db.prepare("SELECT value FROM note").get()?.value;
    } finally {
      db.close();
    }
  };

  place(given.old, release(one), given.packages);
  symlinkSync(join("releases", one), join(f.live, "current"));
  const services = join(release(one), "deploy/mac-services.mjs");
  writeFileSync(join(f.live, "services"), gitId(services));
  await run(join(release(one), "deploy/setup.mjs"));
  assert.equal(await f.page(), page(release(one)));
  const db = new DatabaseSync(join(f.live, "projects.sqlite"));
  db.exec("CREATE TABLE note (value TEXT); INSERT INTO note VALUES ('kept')");
  db.close();

  // The script of the older version does the update.
  place(given.now, join(f.live, "ready", two), given.packages);
  const date = "2026-01-03T10:00:00Z";
  const update = ["update", two, date, ownRepository] as const;
  await run(join(release(one), "deploy/release.mjs"), ...update);
  const end = Date.now() + 30_000;
  while (!(await isBoth())) {
    assert.ok(Date.now() < end, "The dashboard never got its service.");
    await new Promise((done) => setTimeout(done, 200));
  }
  await f.shows(page(release(two)));
  assert.equal(await answers(), 200);
  await hasCommand();

  await run(join(release(two), "deploy/release.mjs"), "rollback");
  assert.equal(await f.page(), page(release(one)));
  assert.equal(await isBoth(), false);
  await hasCommand();
  assert.equal(notes(), "kept");

  await run(join(release(one), "deploy/release.mjs"), "rollback");
  await until(() => f.current() === two);
  await f.shows(page(release(two)));
  assert.equal(notes(), "kept");
}

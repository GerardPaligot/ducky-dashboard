import "../testing/setup.ts";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join as path } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { linux, skip, systemctl } from "../deploy/linux.fixture.ts";
import { systemd } from "../deploy/systemd.mjs";
import { computer, until } from "../server/computers/helper.fixture.ts";
import { openJoined } from "../server/computers/joined.ts";
import { createLink } from "../server/computers/link.ts";
import { openWorld } from "../server/relay/dishonest.fixture.ts";
import { folder } from "../testing/folder.ts";
import { join, leave, type Parts } from "./join.ts";
import { filesIn, label } from "./joined-files.ts";
import { inTerminal } from "./terminal.fixture.ts";

// The real commands and the real service, with a false systemd and a false npm.

const worktree = fileURLToPath(new URL("..", import.meta.url));

async function world(t: TestContext, times = {}) {
  const top = realpathSync(folder("join"));
  const [home, bin, run] = ["home", "bin", "run"].map((name) => {
    mkdirSync(path(top, name), { mode: 0o700 });
    return path(top, name);
  });
  const script = (name: string, text: string) =>
    writeFileSync(path(bin, name), text, { mode: 0o755 });
  const state = path(top, "systemd");
  script("systemctl", systemctl(state));
  script("loginctl", "#!/bin/sh\necho yes\n");
  script("npm", `#!/bin/sh\nln -s '${worktree}node_modules' node_modules\n`);
  script("git", "#!/bin/sh\necho git version 2.50.0\n");
  const { HOME, PATH, XDG_RUNTIME_DIR } = process.env;
  const env = { HOME: home, PATH: `${bin}:${PATH}`, XDG_RUNTIME_DIR: run };
  linux.check!(env.PATH, bin);
  Object.assign(process.env, env);
  t.after(async () => {
    try {
      await systemd.stop(label);
    } finally {
      Object.assign(process.env, { HOME, PATH });
      if (XDG_RUNTIME_DIR === undefined) delete process.env.XDG_RUNTIME_DIR;
      else process.env.XDG_RUNTIME_DIR = XDG_RUNTIME_DIR;
    }
  });
  const relay = await openWorld(t, { times });
  const said: string[] = [];
  const answers: string[] = [];
  const files = filesIn(home);
  const parts: Parts = {
    terminal: {
      say: (text) => void said.push(text),
      ask: async (question) => {
        said.push(question);
        return answers.shift() ?? "yes";
      },
    },
    ...{ manager: systemd, home, env: process.env },
    ...{ platform: "linux", patience: 10_000 },
  };
  return {
    ...{ answers, bin, files, home, parts, relay, said, script },
    // What the services were asked to change.
    calls() {
      const calls = path(state, "calls");
      return existsSync(calls) ? readFileSync(calls, "utf8") : "";
    },
    isHere: () =>
      relay
        .ducky()
        .look()
        .pairings.some((p) => p.isHere),
    log: () => readFileSync(files.log, "utf8"),
  };
}

type World = Awaited<ReturnType<typeof world>>;

const failure = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => assert.fail("It did not fail."),
    (error) => error,
  );
  return [error.code, error.message];
};

const changedNothing = ({ calls, files, relay }: World) => {
  assert.equal(existsSync(files.pairing), false);
  assert.equal(existsSync(files.app), false);
  assert.equal(calls(), "");
  assert.deepEqual(relay.ducky().look().pairings, []);
};

test(
  "a computer joins, serves its Ducky, and leaves while a program runs",
  { skip },
  async (t) => {
    const w = await world(t);
    const answer = await join([w.relay.link("run")], w.parts);
    assert.match(answer, /^This computer joined\. Turn it on in Ducky/);
    assert.match(
      w.said[0],
      /run programs with your account .* read your files/,
    );
    await until(w.isHere, "connected");
    const { files } = w;
    for (const [file, mode] of [
      [files.folder, 0o700],
      [files.pairing, 0o600],
      [files.log, 0o600],
      [files.service, 0o600],
    ] as const)
      assert.equal(statSync(file).mode & 0o777, mode, file);
    assert.deepEqual(Object.keys(systemd.read(label)!.env), ["PATH"]);
    const copied = readdirSync(files.app, {
      recursive: true,
      encoding: "utf8",
    });
    assert.deepEqual(
      copied.filter(
        (name) =>
          !name.startsWith("node_modules") &&
          /\.(test|fixture)\.ts$|(^|\/)\.env/.test(name),
      ),
      [],
    );

    // Ducky starts a program there.
    const joined = openJoined(w.relay.ducky());
    t.after(joined.close);
    const [{ id }] = w.relay.ducky().look().pairings;
    const events = { changed() {}, connected() {} };
    const link = createLink(computer, joined.way(id), events);
    t.after(() => link.close());
    await until(() => link.state().kind === "ready", "ready");
    const pid = path(w.home, "pid");
    void link
      .run({ argv: ["sh", "-c", `echo $$ > '${pid}'; exec sleep 60`] })
      .catch(() => {});
    await until(() => existsSync(pid) && readFileSync(pid, "utf8"), "it runs");

    const second = await failure(join([w.relay.link("run")], w.parts));
    assert.deepEqual(
      [second[0], /already runs agents for /.test(second[1])],
      [1, true],
    );

    assert.match(
      await leave([], w.parts),
      /^Ducky cannot start anything here any more\. .* Paseo and Orca|Orca and Paseo/,
    );
    assert.throws(() => process.kill(Number(readFileSync(pid, "utf8")), 0));
    assert.equal(await systemd.state(label), undefined);
    assert.equal(existsSync(systemd.fileOf(label)), false);
    assert.deepEqual(
      [files.pairing, files.app, files.log].map((file) => existsSync(file)),
      [false, false, true],
    );
    assert.match(
      w.log(),
      /service started\n.*connected to [^\n]+\n[^]*service stopped\n$/,
    );
    await until(() => !w.isHere(), "gone");
    // Again, it has nothing to do.
    assert.match(await leave([], w.parts), /^Ducky cannot start/);
  },
);

test(
  "join refuses each thing that only the owner or another link can change",
  { skip },
  async (t) => {
    const w = await world(t);
    const { parts, relay } = w;
    const run = (args: string[], more: Partial<Parts> = {}) =>
      failure(join(args, { ...parts, ...more }));
    const only = [2, "Only you can do this, in a terminal."];
    const link = relay.link("run");
    assert.deepEqual(await run([link], { terminal: undefined }), only);
    const env = { ...process.env, DUCKY_KEY_FILE: "/key" };
    assert.deepEqual(await run([link], { env }), only);
    assert.deepEqual(await failure(leave([], { ...parts, env })), only);
    w.answers.push(" ");
    assert.deepEqual(await run([]), [
      2,
      "Give the link that ducky pair run printed.",
    ]);
    assert.deepEqual((await run(["https://example.com"]))[0], 2);
    assert.deepEqual((await run([link, "more"]))[0], 2);
    const none = await run([link], { manager: undefined });
    assert.match(none[1], /only on a Mac or on Linux\.\nNothing changed\.$/);
    const manager = { ...systemd, problems: async () => ["One.", "Two."] };
    assert.deepEqual(await run([link], { manager }), [
      1,
      "One.\nTwo.\nNothing changed.",
    ]);
    w.script("xcode-select", "#!/bin/sh\nexit 2\n");
    const mac = await run([link], { platform: "darwin" });
    assert.match(mac[1], /Run xcode-select --install, .* Nothing changed\.$/);
    w.script("git", "#!/bin/sh\nexit 1\n");
    assert.match((await run([link]))[1], /^Git is missing\./);
    w.script("git", "#!/bin/sh\n");
    changedNothing(w);

    w.said.length = 0;
    w.answers.push("y");
    assert.deepEqual(await run([link]), [1, "Nothing was paired."]);
    assert.equal(w.said.length, 2);
    const use = await run([relay.link("use")]);
    assert.match(use[1], /^This link is for a computer that uses Ducky\./);
    // Nobody was asked about it.
    assert.equal(w.said.length, 2);
    changedNothing(w);
  },
);

test(
  "an answer that is lost after Ducky paired still joins",
  { skip },
  async (t) => {
    const w = await world(t);
    let isLost = false;
    w.relay.dishonest.change = ({ side, toward, data }) => {
      if (side !== "call" || toward !== "client" || isLost) return [data];
      if (!existsSync(w.files.pairing)) return [data];
      isLost = true;
      w.relay.dishonest.cut();
      return [];
    };
    assert.match(
      await join([w.relay.link("run")], w.parts),
      /^This computer joined\./,
    );
    assert.ok(isLost);
    await until(w.isHere, "connected");
    assert.equal(w.relay.ducky().look().pairings.length, 1);
  },
);

test("an answer that stays lost asks for a new link", { skip }, async (t) => {
  const w = await world(t);
  w.relay.dishonest.change = ({ side, toward, data }) => {
    if (side !== "call" || toward !== "client") return [data];
    if (!existsSync(w.files.pairing)) return [data];
    w.relay.dishonest.cut();
    return [];
  };
  const [code, text] = await failure(
    join([w.relay.link("run")], { ...w.parts, patience: 1_500 }),
  );
  assert.equal(code, 1);
  assert.match(text, /create a new link with ducky pair run\.$/);
  assert.equal(existsSync(w.files.pairing), false);
  assert.equal(w.calls(), "");
});

test(
  "a service that did not start is repaired with the same command, and an update keeps the pairing",
  { skip },
  async (t) => {
    const w = await world(t);
    const npm = readFileSync(path(w.bin, "npm"), "utf8");
    w.script("npm", "#!/bin/sh\necho no network >&2\nexit 1\n");
    const [code, text] = await failure(join([w.relay.link("run")], w.parts));
    assert.deepEqual(
      [code, text],
      [1, "It is paired, but its service did not start. Run ducky join again."],
    );
    assert.equal(w.said.at(-1), "no network");
    w.script("npm", npm);
    const saved = readFileSync(w.files.pairing, "utf8");
    await join([], w.parts);
    await until(w.isHere, "connected");
    const first = (await systemd.state(label))!.pid;
    writeFileSync(path(w.files.app, "old"), "");
    await join([], w.parts);
    assert.notEqual((await systemd.state(label))!.pid, first);
    assert.equal(existsSync(path(w.files.app, "old")), false);
    assert.equal(readFileSync(w.files.pairing, "utf8"), saved);
    await until(
      () => w.log().split("connected to").length === 3 && w.isHere(),
      "connected again",
    );
  },
);

test(
  "leave works while the relay is gone, and says when the service still runs",
  { skip },
  async (t) => {
    const w = await world(t);
    await join([w.relay.link("run")], w.parts);
    await until(w.isHere, "connected");
    await w.relay.stopRelay();
    // Nothing connects again, also when the service cannot be stopped.
    const manager = {
      ...systemd,
      stop: async () => {},
      forget: async () => {},
    };
    const [code, text] = await failure(leave([], { ...w.parts, manager }));
    assert.equal(code, 1);
    assert.match(text, /still runs here\. Run ducky leave again\.$/);
    await until(() => w.log().endsWith("service stopped\n"), "it ended");
    await leave([], w.parts);
    assert.equal(await systemd.state(label), undefined);
    rmSync(w.files.folder, { recursive: true });
    assert.match(await leave([], w.parts), /^Ducky cannot start/);
  },
);

test(
  "the command asks in a real terminal, and only there",
  { skip },
  async (t) => {
    const w = await world(t);
    const env = { ...process.env, SHELL: "/bin/sh" };
    const no = await inTerminal(["join", w.relay.link("run")], env, "no");
    assert.equal(no.code, 1);
    assert.match(no.said, /Nothing was paired\./);
    changedNothing(w);
    // Without the link as an argument, no other account can read it.
    const yes = await inTerminal(["join"], env, "yes", w.relay.link("run"));
    assert.equal(yes.code, 0, yes.said);
    assert.match(yes.said, /This computer joined\./);
    await until(w.isHere, "connected");
    const left = await inTerminal(["leave"], env);
    assert.equal(left.code, 0, left.said);
    assert.equal(await systemd.state(label), undefined);
  },
);

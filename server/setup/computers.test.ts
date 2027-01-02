import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { refuses, terminal, twice } from "../../command/flow.fixture.ts";
import { type KnownAccount } from "../orchestrators/index.ts";
import { farWorld } from "../computers/world.fixture.ts";
import { actions } from "../actions/index.ts";
import { known } from "../lost.fixture.ts";
import { folderRepository } from "../../services/none/index.ts";
import { app, first } from "../../shared/follow.fixture.ts";
import { invented } from "./setup.fixture.ts";
import { type Services } from "../services.ts";
import { world } from "../workflows.fixture.ts";

test("A computer is added, turned on, changed, checked and turned off", async (t) => {
  const f = await farWorld(t, {}, "paseo", { runs: false });
  const { act, ducky } = terminal(f.w);
  const surely = known(f.w);
  const saved = (name: string) =>
    f.w.services.computers!.saved().find((c) => c.name === name);
  const add = ["computer", "add", "Tower", "paseo"];
  await refuses(act, add, /No computer joined/);
  await refuses(
    act,
    ["computer", "add", "Tower", "pase", "--computer", "tower"],
    /no agent tool pase/,
  );
  const added = await surely(act, ...add, "--computer", "tower.example");
  assert.match(added.shown.lines.join(" "), /stays off/);
  assert.deepEqual(
    [saved("Tower")?.on, saved("Tower")?.ssh],
    [false, "tower.example"],
  );
  await refuses(act, [...add, "--computer", "other"], /already has this name/);
  const on = await surely(act, "computer", "on", "Tower");
  assert.match(on.shown.warnings.join(" "), /the accounts and the commands/);
  await refuses(act, ["computer", "on", "Tower"], /already so/);
  await refuses(act, ["computer", "tools", "Tower", "none"], /Turn it off/);
  assert.equal((await act("computer", "rename", "Tower", "Attic")).code, 0);
  assert.equal((await act("computer", "off", "Attic")).code, 0);
  await surely(act, "computer", "tools", "Attic", "none");
  const { id: _, ...attic } = saved("Attic")!;
  assert.deepEqual(attic, { name: "Attic", on: false, ssh: "tower.example" });
  await refuses(act, ["computer", "on", "Attic"], /computer tools/);

  const far = f.w.services.computers!.saved()[0].name;
  const checked = await act("computer", "check", far);
  assert.match(checked.text, /^Checked .*\nSSH: /);
  const tried = await act(
    ...["computer", "try", "paseo", "codex", "--computer", far],
  );
  assert.match(
    tried.text,
    /Looked again at codex in Paseo on .*\n.*: can start/,
  );
  assert.match(await ducky("computer"), /Attic/);
  await twice(act, "set", "limits.agents." + far, "5");
  assert.match(await ducky("settings", "limits"), /limits\.agents\..*: 5/);
});

test("A computer that joined is added by its name, and its pairing is removed", async (t) => {
  const f = await farWorld(t, {}, "paseo", { isJoined: true, runs: false });
  const removed: string[] = [];
  f.w.services.relay = {
    ...f.w.services.relay!,
    remove(id: string) {
      removed.push(id);
      f.pairings.splice(0);
    },
  } as Services["relay"];
  await f.w.restart();
  const { act } = terminal(f.w);
  const [joined] = f.pairings;
  f.w.services.computers!.change(() => []);
  const add = ["computer", "add", joined.name, "paseo"];
  const { shown } = await known(f.w)(act, ...add);
  assert.match(shown.warnings.join(" "), /They get your tasks/);
  const [saved] = f.w.services.computers!.saved();
  assert.deepEqual([saved.on, saved.pairing], [true, joined.id]);
  const unpair = ["computer", "unpair", joined.name];
  const gone = await known(f.w)(act, ...unpair);
  assert.match(gone.shown.lines[0], /can not run agents/);
  assert.match(gone.shown.warnings[0], /^Ducky cannot reach /);
  assert.deepEqual(removed, [joined.id]);
  await refuses(act, unpair, /There is no paired computer/);
});

test("A project is brought to another computer, when it can be there", async (t) => {
  const f = await farWorld(t, {}, "paseo", { bare: true, runs: false });
  const { act, ducky } = terminal(f.w);
  const [{ name }] = f.w.services.computers!.saved();
  const clone = ["project", "clone", name];
  const sent = async (...args: string[]) => {
    const asked = await act(...clone, ...args, "--json");
    assert.equal(asked.code, 0, asked.text);
    return JSON.parse(asked.text).shown.lines[0];
  };
  assert.match(await sent(), /^It clones example\/app into ~\/ducky\/app /);
  assert.equal(await sent("~/work/app"), "It uses the clone at ~/work/app.");
  await refuses(act, [...clone, "work/app"], /whole path/);
  assert.equal((await act("computer", "off", name)).code, 0);
  await refuses(act, clone, /computer on/);
  await twice(act, "computer", "on", name);

  // The folder there is a clone of this project already.
  const there = f.there.folder("/srv/app");
  await known(f.w)(act, ...clone, there);
  assert.match(await ducky("project", "show", "App"), new RegExp(name));
  await refuses(act, clone, /already on/);
});

test("A project without a service for its code needs its folder there", async () => {
  const project = {
    ...invented({ places: first() }).projects.list()[0],
    repository: folderRepository(app),
  };
  const computers = {
    saved: () => [{ id: "one", name: "Studio", on: true }],
    nameOf: () => "Studio",
  };
  const ducky = invented({
    places: first(),
    more: { services: { computers } },
  });
  const { draft } = actions.find((a) => a.name === "project-clone")!;
  const ask = (folder?: string) =>
    draft(ducky, project as never, { computer: "Studio", folder }, () => "");
  await assert.rejects(ask(), /no service for its code/);
  const made = await ask("~/app");
  assert.deepEqual("request" in made && made.request, {
    ...{ projectId: project.id, computer: "one", folder: "~/app" },
  });
});

test("An account of a computer takes the place of one that it does not have", async (t) => {
  const f = await farWorld(t, {}, "paseo", { runs: false });
  const one = (id: string, owner: string): KnownAccount => ({
    ...{ id, name: id + "@example.com", usable: true, owner },
  });
  f.state.accounts = [one("usual", "you")];
  const { act, ducky } = terminal(f.w);
  const far = f.w.services.computers!.saved()[0].name;
  const allow = ["account", "allow", far, "codex"];
  await refuses(act, [...allow, "other"], /There is no account/);
  const { shown } = await known(f.w)(act, ...allow, "usual");
  // A name can be an email address, and Ducky saves the line.
  assert.match(shown.lines[0], /In place of codex .*: none → usual$/);
  assert.match(await ducky("account"), /Allowed on other computers\n.*usual/);
  await known(f.w)(act, ...allow, "none");
  assert.doesNotMatch(await ducky("account"), /Allowed on other computers/);
});

test("A project gets its account, and a list its commands", async (t) => {
  const w = await world(t);
  const { act, ducky } = terminal(w);
  const surely = known(w);
  const account = ["account", "default", "paseo", "codex"];
  await refuses(act, [...account, "nobody"], /There is no account/);
  await surely(act, ...account, "codex");
  assert.match(await ducky("account"), /default of the project/);
  await surely(act, ...account, "none");
  assert.doesNotMatch(await ducky("account"), /default of the project/);

  const given = (fields: object) =>
    terminal(w, { input: async () => Buffer.from(JSON.stringify(fields)) }).act;
  await refuses(act, ["list", "add", "Chores"], /--stdin/);
  const commands = { list: "cat /invented/one\ncat /invented/two" };
  const add = ["list", "add", "Chores", "--stdin"];
  const { result, shown } = await twice(given(commands), ...add);
  // The owner reads every line of it.
  assert.deepEqual(shown.lines.slice(1, 3), [
    "  cat /invented/one",
    "  cat /invented/two",
  ]);
  assert.match(shown.warnings[0], /with my rights/);
  assert.ok(result.ids.list);
  await surely(
    given({ done: 'echo "$1"', writers: "me" }),
    ...["list", "change", "Chores", "--stdin"],
  );
  assert.match(await ducky("list", "show", "Chores"), /echo "\$1"/);
});

test("A list is tried, and its tasks are only in the answer", async (t) => {
  const w = await world(t);
  type Tried = Awaited<ReturnType<Services["tryList"]>>;
  w.services.tryList = async () =>
    ({
      rows: [{ id: "a", title: "Water the plants" }],
      skipped: { count: 0, reasons: [] },
    }) as unknown as Tried;
  await w.restart();
  const input = async () => Buffer.from('{"list":"cat /invented/one"}');
  const { act } = terminal(w, { input });
  const asked = await act("list", "try", "--stdin", "--json");
  const { code } = JSON.parse(asked.text);
  const done = await act("list", "try", "--stdin", "--confirm", code);
  assert.match(done.text, /1 task\na: Water the plants/);
  const again = await act("list", "try", "--stdin", "--confirm", code);
  assert.equal(again.text, "The command ran.\n");
});

test("An update asks with its changes, and only says that it was asked", async (t) => {
  const w = await world(t);
  const [live, next, before] = ["a", "b", "c"].map((c) => c.repeat(40));
  const asked: unknown[] = [];
  const status = {
    ...{ live: { commit: live }, repository: "sample/ducky", other: true },
    offer: { commit: next, changes: [{ title: "New there" }], gateway: false },
    previous: { commit: before, restores: "2026-01-01" },
    sending: 0,
  };
  let run: { commit: string; at: string; step: string } | undefined;
  w.services.updates = {
    ...{ usual: "example/ducky", lastRun: () => run },
    ...{ hold: () => () => undefined, follow: async () => undefined },
    status: async () => status as never,
    async begin(request: { commit: string }) {
      asked.push(request);
      run = {
        ...{ commit: request.commit, step: "done" },
        at: new Date().toISOString(),
      };
    },
  } as unknown as Services["updates"];
  await w.restart();
  const { act, ducky } = terminal(w);
  const installs = await twice(act, "update", "install");
  assert.match(installs.shown.lines.join(" "), /New there/);
  assert.match(installs.shown.warnings[0], /first version from sample\/ducky/);
  assert.match(installs.result.says, /^Asked for the update/);
  const returns = await twice(act, "update", "return");
  assert.match(returns.shown.warnings[0], /the copy of 2026-01-01/);
  assert.deepEqual(asked, [
    { type: "update", commit: next, repository: "sample/ducky" },
    { type: "rollback", commit: before, repository: undefined },
  ]);
  assert.match(await ducky("update"), /New there/);
});

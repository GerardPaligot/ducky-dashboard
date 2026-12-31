import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { type Bot } from "../shared/schema/bots.ts";
import { teamId } from "../shared/schema/team.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { all, bot, clicked, copy, follow, saving } from "./team.fixture.ts";

const at = (id: string, owner: string) => ({
  ...{ id, name: id + "@example.com", usable: true, owner },
});

// The first project runs on the other computer, and the second one on this Mac.
async function world(t: TestContext) {
  const f = await farWorld(t, {
    ...{ review: undefined, fix: undefined, conflicts: undefined },
  });
  f.w.state.otherAccounts = ["work"];
  f.state.accounts = [at("far", "codex")];
  const { w } = f;
  const change = async (edited: Bot) => {
    const request = all(saving(edited));
    return w.post("team", clicked(await w.read(), request));
  };
  return {
    ...f,
    change,
    // Another account of this Mac, or the first one.
    using: (from: Bot, account: string): Bot => ({
      ...from,
      settings: { ...from.settings, account },
    }),
  };
}

test("A team is checked on the computer of each of its projects", async (t) => {
  const f = await world(t);
  const { w } = f;
  await copy(w);
  const other = (await w.addProject()).sourceId;
  await follow(w, other);
  const mine = await bot(w, teamId, "Bot 1");
  // Nothing of this team runs on the other computer yet.
  const here = await f.change(f.using(mine, "work"));
  assert.equal(here.status, 200, JSON.stringify(here.body));
  assert.equal((await f.change(f.using(mine, "codex"))).status, 200);
  await follow(w, w.root);
  const both = await f.change(f.using(mine, "work"));
  assert.match(
    JSON.stringify(both.body),
    /The Codex account of Bot 1 is not on The Linux computer/,
  );
  f.state.accounts = [at("far", "codex"), at("far-work", "work")];
  const signedIn = await f.change(f.using(mine, "work"));
  assert.equal(signedIn.status, 200);
  assert.ok(!JSON.stringify(signedIn.body).includes("is not on"));
});

test("A bot of a project is checked on its computer, when its setup is new or changed", async (t) => {
  const f = await world(t);
  const [first] = f.w.bots;
  const save = (bot: Bot) => f.w.post("bots", { type: "save", bots: [bot] });
  assert.deepEqual(await save(f.using(first, "work")), {
    status: 409,
    body: {
      error:
        "The Codex account of Bot 1 is not on The Linux computer. Sign in to it there, or allow another one in Settings, under Computers.",
      account: { orchestrator: "paseo", provider: "codex", account: "work" },
    },
  });
  const model = { ...first.settings, model: "no-model" };
  const refused = await save({ ...first, settings: model });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /^Bot 1 on The Linux computer: This model/);
  assert.equal(refused.body.account, undefined);
  // The setup of before stays, and nothing about it is new.
  f.state.accounts = [];
  const renamed = await save({ ...first, name: "Another name" });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
});

test("Bots that are saved together share what Ducky reads there", async (t) => {
  const f = await world(t);
  const { w } = f;
  f.state.accounts = [at("far", "codex"), at("far-work", "work")];
  const asked: string[] = [];
  const paseo = w.services.orchestrators.find((o) => o.id === "paseo")!;
  const { accounts, models } = paseo;
  Object.assign(paseo, {
    accounts: (provider: string, computer?: string) => {
      asked.push("accounts" + (computer ? " there" : ""));
      return accounts(provider, computer as never);
    },
    models: async (...about: Parameters<typeof models>) => {
      asked.push("models");
      await models(...about);
      return [{ id: "one", label: "One", thinkingOptionIds: [] }];
    },
  });
  const mine = w.bots.slice(0, 3).map((b) => {
    const { settings } = f.using(b, "work");
    return { ...b, settings: { ...settings, model: "one" } };
  });
  assert.ok(mine.length > 1);
  const saved = await w.post("bots", { type: "save", bots: mine });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(asked.sort(), ["accounts", "accounts there", "models"]);
});

test("The bot of a project whose computer is away is saved without a check", async (t) => {
  const f = await world(t);
  f.there.become("away");
  const saved = await f.w.post("bots", {
    ...{ type: "save", bots: [f.using(f.w.bots[0], "work")] },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
});

test("A computer that is away refuses no save", async (t) => {
  const f = await world(t);
  const { w } = f;
  await copy(w);
  await follow(w, w.root);
  const mine = await bot(w, teamId, "Bot 1");
  f.there.become("away");
  w.pass(1);
  const team = await f.change(f.using(mine, "work"));
  assert.equal(team.status, 200, JSON.stringify(team.body));
  // The bot of the project that follows the team has it too.
  const theirs = await bot(w, w.root, "Bot 1");
  assert.equal(theirs.settings.account, "work");
});

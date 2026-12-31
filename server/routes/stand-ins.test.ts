import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { standInList } from "../../shared/schema/stand-ins.ts";
import { farWorld } from "../computers/world.fixture.ts";
import { type KnownAccount } from "../orchestrators/index.ts";

const at = (id: string, owner: string, more: Partial<KnownAccount> = {}) => ({
  ...{ id, name: id + "@example.com", usable: true, owner, ...more },
});

async function world(t: TestContext) {
  const f = await farWorld(t);
  f.state.accounts = [at("company", "you", { usual: true })];
  const key = { orchestrator: "paseo", provider: "codex", account: "codex" };
  return {
    ...f,
    key,
    // The lists are shared for some seconds.
    async rows() {
      f.w.pass(1);
      const { body, status } = await f.w.get(
        "stand-ins?computer=" + f.computer,
      );
      assert.equal(status, 200, JSON.stringify(body));
      assert.ok(!JSON.stringify(body).toLowerCase().includes("owner"));
      return standInList.parse(body).rows;
    },
    allow: (other: string | null, more: object = {}) =>
      f.w.post("stand-ins", { ...key, computer: f.computer, other, ...more }),
  };
}

test("An account of the bots has one row, with what takes its place", async (t) => {
  const f = await world(t);
  const [row, ...more] = await f.rows();
  assert.deepEqual(more, []);
  const choices = [
    ...[{ id: "company", name: "company@example.com", usable: true }],
  ].map((a) => ({ ...a, usual: true }));
  assert.deepEqual(
    { ...row, problem: undefined },
    {
      ...{ ...f.key, name: "Codex", state: "missing", choices },
      ...{ problem: undefined },
    },
  );
  assert.match(row.problem!, /^The Codex account is not on The Linux computer/);
  assert.equal((await f.allow("company")).status, 200);
  const [allowed] = await f.rows();
  assert.deepEqual([allowed.state, allowed.other], ["allowed", "company"]);
  // Somebody else signed in there with the same ID.
  f.state.accounts = [at("company", "they")];
  const [changed] = await f.rows();
  assert.deepEqual([changed.state, changed.other], ["missing", undefined]);
  assert.equal((await f.allow("company")).status, 200);
  assert.equal((await f.allow(null)).status, 200);
  const [removed] = await f.rows();
  assert.deepEqual([removed.state, removed.other], ["missing", undefined]);
});

test("An account that cannot be used there cannot take a place", async (t) => {
  const f = await world(t);
  f.state.accounts = [
    at("company", "you"),
    at("old", "they", { usable: false }),
  ];
  for (const [answer, status] of [
    [await f.allow("old"), 409],
    [await f.allow("gone"), 409],
    [await f.allow("company", { account: "gone" }), 409],
    [await f.allow("company", { computer: "computer-00000000" }), 409],
    [await f.allow("company", { orchestrator: "other" }), 400],
  ] as const)
    assert.equal(answer.status, status, JSON.stringify(answer.body));
  f.state.unread = true;
  assert.equal((await f.allow("company")).status, 502);
  assert.equal((await f.rows())[0].state, "unread");
  f.there.become("away");
  const away = await f.w.get("stand-ins?computer=" + f.computer);
  assert.equal(away.status, 502);
});

test("A computer says if it has what a bot needs, and nothing while it is away", async (t) => {
  const f = await world(t);
  const ask = async (more: Record<string, string> = {}) => {
    f.w.pass(1);
    const query = new URLSearchParams({
      ...{ ...f.key, computer: f.computer, bot: f.w.bots[0].id, ...more },
    });
    return (await f.w.get("setups?" + query)).body;
  };
  assert.deepEqual(await ask(), {
    state: "missing",
    problem:
      "The Codex account of Bot 1 is not on The Linux computer. Sign in to it there, or allow another one in Settings, under Computers.",
  });
  f.state.accounts = [at("far", "codex")];
  assert.deepEqual(await ask(), { state: "same", name: "far@example.com" });
  const model = await ask({ model: "other-model" });
  assert.equal(model.state, "same");
  assert.match(model.problem, /^This model or reasoning level/);
  // The form can have the usual account of the computer.
  f.state.accounts = [at("far", "you", { usual: true })];
  assert.equal((await ask({ account: "active" })).state, "usual");
  f.there.become("away");
  assert.deepEqual(await ask(), { state: "away" });
});

test("The accounts there say which one is the one of this Mac", async (t) => {
  const f = await world(t);
  const ask = async () => {
    const { body } = await f.w.get(
      `accounts?orchestrator=paseo&provider=codex&computer=${f.computer}&account=codex&bot=${f.w.bots[0].id}`,
    );
    assert.ok(!JSON.stringify(body).includes("owner"));
    return [body.preferred, body.there.state, body.there.account];
  };
  assert.deepEqual(await ask(), ["company", "missing", undefined]);
  f.state.accounts = [at("company", "you", { usual: true }), at("x", "codex")];
  assert.deepEqual(await ask(), ["company", "same", "x"]);
});

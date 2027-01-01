import "../testing/setup.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { type AddressInfo } from "node:net";
import { test } from "node:test";
import { reviewPath } from "../shared/local.ts";
import { admit, type Gate, type KeyKind } from "./access.ts";
import { command } from "./caller.fixture.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { keyOf, mergeable, reportOf } from "./final.fixture.ts";
import { createDucky } from "./server.ts";
import { fakeServices } from "./services.fixture.ts";
import { automatic, uuid, world } from "./workflows.fixture.ts";

// The rule for the commands of the owner never stops the job of a bot.

// Who finds the key of each kind. A new kind does not compile without its line.
const finders: Record<KeyKind, keyof Gate> = {
  ...{ lead: "findLead", check: "findCheck", lesson: "findLesson" },
  ...{ garden: "findGarden", compass: "findCompass", block: "findBlock" },
  ...{ choice: "findChoice", starter: "findStarter", talk: "findTalk" },
  ...{ design: "findDesignCheck", review: "findReview", fix: "findFix" },
  ...{ name: "findName", end: "findEnd", judge: "findJudge" },
  ...{ compare: "findComparison", split: "findSplit" },
};

test("The key of each kind of bot opens its own routes, whoever the command says it is", async (t) => {
  const { local, routes } = createDucky(fakeServices);
  t.after(() => local.close());
  let judged = 0;
  const gate = {
    ...{ csrf: "token", routes, findDevice: () => undefined },
    judge: async () => {
      judged++;
      return { status: 403, body: { error: "It was asked." } };
    },
    ...Object.fromEntries(
      Object.entries(finders).map(([kind, finder]) => [
        finder,
        (key: string) => (key === kind ? { id: "one" } : undefined),
      ]),
    ),
  } as unknown as Gate;
  const server = createServer(async (req, res) => {
    const admitted = await admit(req, gate);
    const [status, body] =
      "status" in admitted ? [admitted.status, admitted.body] : [200, {}];
    res.writeHead(status).end(JSON.stringify(body));
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  for (const key of Object.keys(finders)) {
    const own = routes.filter(({ access }) => access?.only === key);
    assert.ok(own.length, key);
    for (const { method, path: pattern } of own)
      for (const caller of ["paseo:bot", "unclear", "none", null]) {
        const path = pattern
          .replace(":id", crypto.randomUUID())
          .replace(/:\w+/, "1");
        const { body, status } = await command(`http://127.0.0.1:${port}`, {
          ...{ method, path, caller, key, action: "ask" },
        });
        const says = `${key} ${method} ${path} ${caller}`;
        assert.equal(status, 200, `${says} ${JSON.stringify(body)}`);
      }
  }
  assert.equal(judged, 0);
});

const sends = { method: "POST", path: reviewPath, action: "ask" };

for (const tool of ["paseo", "orca"] as const) {
  test(`An implementer and a reviewer in ${tool} send their reports`, async (t) => {
    const w = await world(t, { ...automatic, review: [uuid(2)] }, tool);
    const { origin } = w.page();
    const request = await w.launch();
    w.write(request);
    await w.observe();
    w.openPull(request, mergeable);
    const report = reportOf(w.state.pull!.headRefOid);
    const author = w.agent(request.requestId);
    const first = await command(origin, {
      ...{ ...sends, key: keyOf(w.state.sent[0].prompt) },
      ...{ caller: `${tool}:${author}`, body: { report } },
    });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    w.end(author);
    await w.observe();
    const [{ requestId }] = request.workflow!.review!;
    const { prompt } = w.state.started.find((s) => s.requestId === requestId)!;
    const second = await command(origin, {
      ...{ ...sends, key: keyOf(prompt) },
      ...{ caller: "unclear", body: { report: { ...report, findings: [] } } },
    });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    const { reports } = await w.run();
    assert.deepEqual(
      reports!.map(({ by, state }) => [by, state]),
      [
        [uuid(1), "checked"],
        [uuid(2), "checked"],
      ],
    );
  });

  test(`An implementer and a reviewer in ${tool} on another computer send their reports`, async (t) => {
    const f = await farWorld(t, {}, tool);
    f.w.state.inDucky = { summary: false };
    const { origin } = f.w.page();
    const { connect } = f.there;
    // Its key is only in a file there.
    const keyIn = (prompt: string) => {
      const [, file] = [...prompt.matchAll(/-H "@(\/[^"]+)"/g)].at(-1)!;
      return keyOf(readFileSync(f.there.path(file), "utf8").trim() + '"');
    };
    const request = await f.start(f.onIt());
    f.write(request);
    await f.w.observe();
    const commit = () => f.state.said.split(" ").at(-1)!;
    const first = await command(origin, {
      ...{ ...sends, key: keyIn(f.state.sent[0].prompt), connect },
      ...{ caller: `${tool}:far-${request.requestId}` },
      body: { report: reportOf(commit()) },
    });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    f.write(request);
    await f.w.observe();
    await f.w.observe();
    const [, review] = f.state.started;
    const second = await command(origin, {
      ...{ ...sends, key: keyIn(review.prompt), connect },
      ...{ caller: `${tool}:far-${review.requestId}` },
      body: { findings: [], report: reportOf(commit()) },
    });
    assert.equal(second.status, 200, JSON.stringify(second.body));
  });
}

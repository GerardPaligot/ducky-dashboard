import "../testing/setup.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { other, skip, world } from "./release.fixture.ts";

// Only two at once, because `release.test.ts` can run at the same time.
describe("release from another repository", { concurrency: 2, skip }, () => {
  const updates = { repository: other };

  test("The first version from another repository asks for its name, and a rollback returns", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.publish([one, "SUCCESS"]);
    assert.ok((await f.run()).ok);
    const { repository: own } = f.facts(one);
    assert.match(own, /^[\w-]+\/[\w-]+$/);
    f.sql("INSERT INTO note VALUES ('kept')");
    const two = f.alone("two");
    f.publishOther([two, "SUCCESS"]);
    f.settings({ updates });

    const refused = await f.run();
    assert.equal(refused.ok, false);
    assert.match(
      refused.text,
      /This is the first version from sample\/ducky\..*npm run release -- latest sample\/ducky/,
    );
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.kept(), [one]);

    const done = await f.run("latest", other);
    assert.ok(done.ok, done.text);
    assert.equal(await f.page(), "two");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "kept");
    assert.deepEqual(f.facts(two), {
      ...{ date: "2026-01-02T10:00:00Z", repository: other },
    });
    assert.equal(f.downloads().at(-1), "repos/" + other);
    // The next ones are ordinary.
    const three = f.commit("three");
    f.publishOther([three, "SUCCESS"], [two, "SUCCESS"]);
    assert.ok((await f.run()).ok);
    assert.equal(await f.page(), "three");
    assert.ok((await f.run("rollback", two)).ok);

    const back = await f.run("latest", own);
    assert.ok(back.ok, back.text);
    assert.equal(await f.page(), "one");
    assert.ok((await f.run("rollback")).ok);
    assert.equal(await f.page(), "two");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "kept");
  });

  test("A return to the version before works after the first one from another repository", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.sql("INSERT INTO note VALUES ('kept')");
    const two = f.alone("two");
    assert.ok((await f.run("update", two, "2026-01-01T00:00:00Z", other)).ok);
    assert.equal(await f.page(), "two");
    const back = await f.run("rollback");
    assert.ok(back.ok, back.text);
    assert.equal(await f.page(), "one");
    assert.equal(f.linked("current"), one);
    assert.equal(f.sql("SELECT value FROM note")[0].value, "kept");
  });

  test("A version that was prepared from the other repository gets the new name", async (t) => {
    const f = await world(t);
    await f.release("one");
    const two = f.commit("two");
    const date = "2026-01-02T10:00:00Z";
    assert.ok((await f.run("prepare", two, date, "example/ducky")).ok);
    assert.equal(f.facts(two).repository, "example/ducky");
    f.npm();
    assert.ok((await f.run("update", two, date, other)).ok);
    assert.deepEqual(f.npm(), []);
    assert.deepEqual(f.facts(two), { date, repository: other });
  });

  test("Another repository that does not answer, or settings that are wrong, change nothing", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.settings({ updates });
    const silent = await f.run();
    assert.equal(silent.ok, false);
    assert.match(silent.text, /GitHub does not answer/);
    f.publishOther([f.commit("two"), "FAILURE"]);
    assert.match((await f.run()).text, /No recent commit of main passed/);
    f.settings([]);
    assert.match((await f.run()).text, /cannot read settings\.json/);
    assert.match((await f.run("latest", "ducky")).text, /^Usage/);
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.kept(), [one]);
    // They are not needed for these.
    await f.release("three");
    assert.ok((await f.run("rollback")).ok);
  });

  test("The commands for the macOS services get the files of another repository", async (t) => {
    const f = await world(t);
    await f.release("one", { services: "old" });
    f.publishOther([f.alone("two", { services: "new" }), "SUCCESS"]);
    f.settings({ updates });
    const refused = await f.run();
    assert.equal(refused.ok, false);
    assert.match(
      refused.text,
      /git fetch https:\S+sample\/ducky\.git main && git switch --detach FETCH_HEAD && npm ci\n.*remote:setup.*\nnpm run release -- latest sample\/ducky/,
    );
  });
});

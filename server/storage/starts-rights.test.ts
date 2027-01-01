import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { checking } from "../final.fixture.ts";
import { backUp, restore } from "./backups.ts";

const copy = "copy.sqlite";

test("After a restore, the time of the owner is no way back for the Chief of Staff", async (t) => {
  const w = await checking(t);
  const choose = async (by: "you" | "later") => {
    for (const type of ["answering", "approving"])
      assert.equal(
        (await w.post("workflows", { type, sourceId: w.root, by })).status,
        200,
      );
  };
  await choose("later");
  backUp(w.dbPath, copy);
  await choose("you");
  await w.restart(() => void restore(w.dbPath, copy));
  const { answering, approving } = (await w.read()).workflows!;
  assert.deepEqual([answering![0].by, approving![0].by], ["you", "you"]);
});

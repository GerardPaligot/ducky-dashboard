import { checkout } from "../fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renameSync } from "node:fs";
import { toolErrors } from "../messages.ts";
import { discover } from "./index.ts";
import { createPaseo } from "./paseo.ts";

test("A followed checkout that moved is an error, not a missing CLI", async () => {
  // Node reports ENOENT for a missing command and for a missing folder.
  const paseo = createPaseo(async () => {
    throw Object.assign(Error(), { code: "ENOENT" });
  });
  const read = () => discover([paseo], () => new Set());
  assert.deepEqual((await read()).errors, []);
  renameSync(checkout, checkout + "-moved");
  const catalog = await read();
  assert.deepEqual(catalog.errors, ["paseo"]);
  assert.match(toolErrors(catalog).paseo ?? "", /DUCKY_REPOSITORY/);
});

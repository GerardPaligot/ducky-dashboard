import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("The database path may start with the home folder", () => {
  const config = fileURLToPath(new URL("config.ts", import.meta.url));
  const read = (DUCKY_DB?: string) =>
    execFileSync(
      process.execPath,
      [
        ...["--import", import.meta.resolve("tsx"), "--input-type=module"],
        ...[
          "-e",
          `import { dbPath } from ${JSON.stringify(config)}; console.log(dbPath)`,
        ],
      ],
      { env: { HOME: "/home/me", ...(DUCKY_DB ? { DUCKY_DB } : {}) } },
    )
      .toString()
      .trim();
  assert.equal(read("~/data/ducky.sqlite"), "/home/me/data/ducky.sqlite");
  assert.equal(read("/data/ducky.sqlite"), "/data/ducky.sqlite");
  assert.equal(read(), "/home/me/.ducky/projects.sqlite");
});

import "../testing/setup.ts";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

test("The parts of CI have every proof, each one once", () => {
  const ci = readFileSync(root + ".github/workflows/ci.yml", "utf8");
  const [, command] = ci.match(
    /names=\$\((.*)\)\n\s*npm run proof -- \$names/,
  )!;
  // The tests have parts too, before those of the proofs.
  const [, list] = [...ci.matchAll(/part: \[([\d, ]+)\]/g)].at(-1)!;
  const parts = list.split(",").map(Number);
  const names = parts.flatMap((part) =>
    execFileSync(
      "sh",
      ["-c", command.replace("${{ matrix.part }}", `${part}`)],
      {
        cwd: root,
        encoding: "utf8",
      },
    )
      .split("\n")
      .filter(Boolean),
  );
  const found = readdirSync(root + "proofs").filter((f) => f.endsWith(".mjs"));
  assert.deepEqual(names.sort(), found.map((f) => f.slice(0, -4)).sort());
});

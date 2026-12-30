// Runs every proof, or only the named ones: `npm run proof -- plans tasks`. Prints one
// line for each, and output only for failures.
import { readdirSync } from "node:fs";
// The temporary folders of the proofs and of Chrome go with this process.
import "../testing/folder.ts";
import { full } from "./full.mjs";
import { root } from "./git.mjs";
import { guarded, limit, resultOf } from "./guarded.mjs";
import { endWithStarter } from "./starter.mjs";
import { unlessPassed } from "./unless-passed.mjs";

endWithStarter();

const found = readdirSync(root + "/proofs")
  .filter((file) => file.endsWith(".mjs"))
  .map((file) => file.slice(0, -".mjs".length));
const named = process.argv.slice(2);
const unknown = named.filter((name) => !found.includes(name));
if (unknown.length || !found.length) {
  console.error(
    unknown.length
      ? `No proof is named ${unknown.join(", ")}. Choose from: ${found.join(", ")}.`
      : "No proof was found in proofs/.",
  );
  process.exit(1);
}

// The named proofs use the last build. CI builds before.
const build = !named.length && !process.env.CI;
const run = async (hold) =>
  resultOf(
    await guarded({
      command: process.execPath,
      args: [
        root + "/scripts/prove.mjs",
        ...(build ? ["--build"] : []),
        ...(named.length ? named : found),
      ],
      env: process.env,
      seconds: named.length ? 0 : limit,
      hold,
    }),
  );

if (named.length) await run(() => {});
// With this variable, `live` reads more than these files.
else await (process.env.DUCKY_LIVE_READ ? full : unlessPassed)("proofs", run);

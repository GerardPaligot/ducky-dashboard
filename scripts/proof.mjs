// Runs the proofs that the change concerns. `npm run proof -- all` runs every proof, and
// `npm run proof -- plans tasks` the named ones. Prints one line for each, and output only
// for failures.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { normalize } from "node:path/posix";
// The temporary folders of the proofs and of Chrome go with this process.
import "../testing/folder.ts";
import { chooseProofs, prepare } from "./choose-proofs.mjs";
import { changes } from "./choose.mjs";
import { git, isWorktree, root } from "./git.mjs";
import { guarded, limit, resultOf } from "./guarded.mjs";
import { longestFirst, readTimes } from "./proof-times.mjs";
import { endWithStarter } from "./starter.mjs";
import { unlessPassed } from "./unless-passed.mjs";

endWithStarter();

const found = readdirSync(root + "/proofs")
  .filter((file) => file.endsWith(".mjs"))
  .map((file) => file.slice(0, -".mjs".length));
const given = process.argv.slice(2);
// CI says itself which proofs each of its machines runs.
const all = given.includes("all") || (!given.length && !!process.env.CI);
const named = given.filter((name) => name !== "all");
const unknown = named.filter((name) => !found.includes(name));
const problem = unknown.length
  ? `No proof is named ${unknown.join(", ")}. Choose from: ${found.join(", ")}.`
  : !found.length
    ? "No proof was found in proofs/."
    : all && named.length
      ? "`all` runs every proof, so give no other name."
      : undefined;
if (problem) {
  console.error(problem);
  process.exit(1);
}

const filesOf = () =>
  git(
    ...["ls-files", "-z", "--cached", "--others"],
    "--exclude-per-directory=.gitignore",
  )
    .split("\0")
    .filter(Boolean)
    .map(normalize);

// The proofs of the change, or nothing when the files cannot say which.
function choose() {
  const every = (why) => console.log(`Every proof runs, because ${why}.`);
  if (!isWorktree()) return every("this folder has no Git");
  let changed;
  try {
    changed = changes().files;
  } catch {
    return every("Git cannot say what changed");
  }
  const files = filesOf().filter((file) => existsSync(`${root}/${file}`));
  const read = (file) => readFileSync(`${root}/${file}`, "utf8");
  const { all: file, chosen } = chooseProofs(changed, prepare(files, read));
  if (file) return every(`${file} changed, and it can concern each of them`);
  console.log(
    chosen.size
      ? `The change concerns ${chosen.size} of ${found.length} proofs:`
      : "The change concerns no proof, so none ran. `npm run proof -- all` runs every proof.",
  );
  for (const [name, why] of chosen) console.log(`  ${name}: ${why}`);
  return [...chosen.keys()];
}

const chosen = named.length || all ? undefined : choose();
const sizeOf = (name) => statSync(`${root}/proofs/${name}.mjs`).size;
const names = named.length
  ? named
  : longestFirst(chosen ?? found, readTimes(), sizeOf);
// The named proofs use the last build. CI builds before.
const build = !named.length && !process.env.CI;
const run = async () =>
  resultOf(
    await guarded({
      command: process.execPath,
      args: [
        root + "/scripts/prove.mjs",
        ...(build ? ["--build"] : []),
        ...names,
      ],
      env: process.env,
      seconds: named.length ? 0 : limit,
    }),
  );

// With this variable, `live` reads more than these files.
if (named.length || chosen || process.env.DUCKY_LIVE_READ) {
  if (names.length) await run();
} else await unlessPassed("proofs", run);

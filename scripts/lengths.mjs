// Refuses a code file that is too long. The files that were already longer are in
// `long-files.json` with their length: they can become shorter, but not longer.
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "./git.mjs";

const limit = 800;
const list = "scripts/long-files.json";
const folders =
  "before,browser,command,deploy,evals,proofs,relay,scripts,server,services,shared,testing";
const endings = "ts,tsx,mjs,js,css,sh";

// A release has no Git, so this does not ask it for the files.
const lengths = new Map(
  globSync([`{${folders}}/**/*.{${endings}}`, `*.{${endings}}`], {
    cwd: root,
    exclude: ["**/node_modules", "**/dist", "proofs/output"],
  })
    .sort()
    .map((file) => [
      file,
      readFileSync(join(root, file), "utf8").split("\n").length - 1,
    ]),
);
const listed = JSON.parse(readFileSync(join(root, list), "utf8"));

const problems = [];
for (const [file, lines] of lengths) {
  if (lines <= limit) continue;
  const known = listed[file];
  if (!known) {
    const [, name, ending] = file.match(/^(.*?)((?:\.\w+)+)$/);
    problems.push(
      `${file} has ${lines} lines, and the limit is ${limit}. Move one subject to a file of its own, such as ${name}-<subject>${ending}.`,
    );
  } else if (lines > known.lines)
    problems.push(
      `${file} has ${lines} lines, and had ${known.lines}. It can only get shorter. Put the new part in a file of its own.`,
    );
}
for (const [file, { why }] of Object.entries(listed))
  if ((lengths.get(file) ?? 0) <= limit)
    problems.push(`Remove ${file} from ${list}: it does not need it any more.`);
  else if (!why?.trim())
    problems.push(`Say in ${list} why ${file} is longer than ${limit} lines.`);

if (problems.length) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}

// Refuses a package whose licence is not in the list below, or that names none. It reads
// each package-lock.json of the project, so nothing has to be installed.
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Each one lets Ducky keep Apache 2.0. Before you add one, read what it asks for.
const accepted = [
  "0BSD",
  "Apache-2.0",
  "BlueOak-1.0.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "MIT",
  "MPL-2.0",
  // The fonts.
  "OFL-1.1",
];

// The problems of a folder, one line for each.
export function problemsIn(root) {
  const locks = globSync("**/package-lock.json", {
    cwd: root,
    exclude: ["**/node_modules"],
  }).sort();
  if (!locks.length) return ["There is no package-lock.json to read."];
  return locks.flatMap((lock) => {
    const { packages } = JSON.parse(readFileSync(join(root, lock), "utf8"));
    if (!packages)
      return [`${lock} has no list of packages. Write it again with npm.`];
    return Object.entries(packages).flatMap(([path, { license, link }]) => {
      // The others are folders of the project, or links to them.
      if (!path.includes("node_modules/") || link) return [];
      if (accepted.includes(license)) return [];
      const what = license
        ? `has the licence ${JSON.stringify(license)}, which is not in the list of scripts/licences.mjs`
        : "names no licence";
      return [`${lock}: ${path} ${what}.`];
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = problemsIn(fileURLToPath(new URL("..", import.meta.url)));
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}

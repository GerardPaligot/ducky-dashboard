// Full runs that passed, each with the exact content of its files. The same files in
// another worktree of this repository have the same result.
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { arch, platform, release } from "node:os";
import { join } from "node:path";
import { git, root, shared } from "./git.mjs";
import { say } from "./say.mjs";

const week = 7 * 86_400_000;
// `npm ci` writes here what it installed.
const packages = "node_modules/.package-lock.json";

// The content of every file that the checks can see, with this Node and this system. The
// stamps also show a change that was undone. Undefined if something cannot be read.
function read() {
  try {
    const folder = shared();
    if (!folder) return;
    // Git can ignore more, with rules that the checks do not know.
    const files = git(
      ...["ls-files", "-z", "--cached", "--others"],
      "--exclude-per-directory=.gitignore",
    );
    // A conflict gives the same name several times.
    const names = new Set(files.split("\0").filter(Boolean).sort());
    const system = [process.version, platform(), arch(), release()];
    const hash = createHash("sha256").update(JSON.stringify(system));
    const stamps = [];
    const top = realpathSync.native(root);
    for (const name of [packages, ...names]) {
      const path = join(root, name);
      const found = lstatSync(path, { bigint: true, throwIfNoEntry: false });
      // Git still lists a file that was removed without it. The packages must be there.
      if (!found && name !== packages) continue;
      const link = found.isSymbolicLink();
      const bytes = link ? Buffer.from(readlinkSync(path)) : readFileSync(path);
      // On a Mac, Git does not see that only the case of a name changed.
      if (!link && realpathSync.native(path) !== join(top, name)) return;
      const runs = Boolean(found.mode & 0o100n);
      hash.update(JSON.stringify([name, link, runs, bytes.length]));
      hash.update(bytes);
      stamps.push([name, found.ctimeNs, found.size, found.ino].join());
    }
    const content = hash.digest("hex");
    return {
      passed: join(folder, "passed"),
      file: (kind) => join(folder, "passed", `${kind}-${content}.json`),
      stamps: stamps.join("\n"),
      content,
    };
  } catch {
    return;
  }
}

// When and where these files passed, in the last 7 days.
export function known(kind) {
  const files = read();
  if (!files) return;
  try {
    const { at, place } = JSON.parse(readFileSync(files.file(kind), "utf8"));
    const age = Date.now() - at;
    if (typeof place !== "string" || !(age >= 0 && age < week)) return;
    const date = new Date(at).toLocaleString("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
    });
    return `on ${date} in ${place}`;
  } catch {
    return;
  }
}

// Reads the files before a full run. Returns what to call with its result.
export function record(kind) {
  const before = read();
  return (result) => {
    if (!before || result === "stopped") return;
    const after = read();
    if (after?.content !== before.content || after.stamps !== before.stamps)
      return;
    const file = before.file(kind);
    try {
      // The same files passed earlier, and now they do not.
      if (result === "failed") return rmSync(file, { force: true });
      mkdirSync(before.passed, { recursive: true });
      for (const name of readdirSync(before.passed)) {
        const path = join(before.passed, name);
        const { mtimeMs } = lstatSync(path, { throwIfNoEntry: false }) ?? {};
        if (Date.now() - mtimeMs > week) rmSync(path, { force: true });
      }
      const draft = `${file}.${process.pid}`;
      writeFileSync(draft, JSON.stringify({ at: Date.now(), place: root }));
      renameSync(draft, file);
    } catch {
      say("cannot keep the result, so the same files will run again.");
    }
  };
}

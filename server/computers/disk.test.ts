import "../../testing/setup.ts";
import assert from "node:assert/strict";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { folder } from "../../testing/folder.ts";
import { databases } from "./databases.fixture.ts";
import { diskHere, exists, isGone, readText } from "./disk.ts";

// Everything else in `server/` reads the files of a project, which can be on another
// computer, so it goes through `Disk`.
const allowed: Record<string, string> = {
  "server/command-link.ts": "links the command of the terminal",
  "server/computers/disk.ts": "is the disk of this Mac",
  "server/computers/ssh.ts": "reads the helper of Ducky",
  "server/files.ts": "reads the page of Ducky",
  "server/index.ts": "makes the folder of the database",
  "server/keys-end.ts": "removes the files of the keys",
  "server/keys.ts": "writes the files of the keys",
  "server/private-folder.ts": "makes the private folders of Ducky",
  "server/storage/backups.ts": "copies the database",
  "server/storage/bots.ts": "copies the database",
  "server/storage/kinds.ts": "copies the database",
  "server/storage/projects.ts": "opens the database",
  "server/storage/release.ts": "reads the release of Ducky",
  "server/storage/settings.ts": "reads the settings of Ducky",
  "server/storage/starts-return.ts": "opens the database",
  "server/updates.ts": "reads the release of Ducky",
  "server/ways.ts": "marks an old database",
};

test("only the data of Ducky is read without `Disk`", () => {
  const found = readdirSync("server", { recursive: true })
    .map((name) => join("server", String(name)))
    .filter((name) => /(?<!\.test|\.fixture)\.ts$/.test(name))
    .filter((name) => /from "node:fs/.test(readFileSync(name, "utf8")));
  for (const name of found)
    assert.ok(allowed[name], `${name} must read files with \`Disk\`.`);
  // A line that is not needed any more would hide the next mistake.
  assert.deepEqual(
    Object.keys(allowed).filter((name) => !found.includes(name)),
    [],
  );
});

test("a link, a folder and a missing file are told apart", async () => {
  const at = folder("disk");
  const file = join(at, "file");
  writeFileSync(file, "0123456789");
  mkdirSync(join(at, "folder"));
  symlinkSync(file, join(at, "link"));
  symlinkSync(join(at, "gone"), join(at, "broken"));
  const names = ["file", "folder", "link", "broken", "gone", "file/in"];
  const places = names.map((name) => join(at, name));
  const kinds = async (follow: boolean) =>
    (await diskHere.infos(places, { follow })).map((found) =>
      "code" in found ? found.code : found.kind,
    );
  assert.deepEqual(await kinds(false), [
    ...["file", "folder", "link", "link", "ENOENT", "ENOTDIR"],
  ]);
  assert.deepEqual(await kinds(true), [
    ...["file", "folder", "file", "ENOENT", "ENOENT", "ENOTDIR"],
  ]);
  assert.equal(await exists(diskHere, join(at, "broken")), false);
  assert.equal(await isGone(diskHere, join(at, "broken")), false);
  assert.equal(await isGone(diskHere, join(at, "gone")), true);
  await assert.rejects(diskHere.read(join(at, "link")), { code: "ELOOP" });
  await assert.rejects(diskHere.read(join(at, "folder")), { code: "ENOTFILE" });
  assert.equal(await readText(diskHere, join(at, "link")), "0123456789");
  const part = await diskHere.read(file, { start: 3, limit: 4 });
  assert.equal(part.bytes.toString(), "3456");
  assert.equal(part.size, 10);
  await assert.rejects(diskHere.write(file, ""), { code: "EEXIST" });
});

test("a database is read without a trace, also while another program has it open", async () => {
  await databases(diskHere);
});

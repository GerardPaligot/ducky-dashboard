import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error The scripts have no types.
import { problemsIn } from "./private.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

// A project with this check, and a home folder for the private words. Each bad value in this
// file is made of parts, or the check would find it here.
function world() {
  const [app, home] = [folder("private"), folder("private-home")];
  const write = (name: string, text: string | Buffer, place = app) => {
    mkdirSync(dirname(join(place, name)), { recursive: true });
    writeFileSync(join(place, name), text);
  };
  write(".gitignore", readFileSync(join(root, ".gitignore")));
  mkdirSync(join(app, "scripts"));
  mkdirSync(join(app, "shared"));
  for (const file of ["scripts/private.mjs", "shared/private-addresses.ts"])
    cpSync(join(root, file), join(app, file));
  return {
    app,
    write,
    words: (text: string) => write(".ducky/private-words", text, home),
    home,
    run() {
      const { status, stderr, stdout } = spawnSync(
        process.execPath,
        [join(app, "scripts/private.mjs")],
        { env: { ...process.env, HOME: home }, encoding: "utf8" },
      );
      return { status, lines: (stdout + stderr).split("\n").filter(Boolean) };
    },
  };
}

const ip = (...parts: number[]) => parts.join(".");
const domain = (...parts: string[]) => parts.join(".");

const rules = {
  "a home folder": {
    bad: [
      "/Users/" + "bob/x",
      'cwd: "/home/' + 'bob"',
      "file:///Users/" + "bo",
    ],
    good: ["/Users/sample/x", "/home/me", "/api/Users/" + "bob", "~/work"],
  },
  "a private network address": {
    bad: [
      ...[ip(10, 0, 0, 1), ip(172, 16, 0, 1), ip(172, 31, 9, 9)],
      ...[ip(192, 168, 1, 2), ip(169, 254, 1, 1), ip(100, 64, 0, 1) + ":80"],
      ...["--allow fd12" + ":3456::1", "[FC00" + "::1]:80", "fe80" + "::1%en0"],
    ],
    good: [
      ...["192.0.2.1", "198.51.100.2", "127.0.0.1", "172.32.0.1"],
      ...["100.128.0.1", "version 1.10.0.0.1"],
      ...["2001:db8::1", "::1", "commit fd12", "fd12: a title"],
    ],
  },
  "a domain that is not in the list of scripts/private.mjs": {
    bad: [
      "https://" + domain("ducky", "somewhere", "co"),
      "user@" + domain("vps", "somewhere", "net"),
      "Open " + domain("somewhere", "fr") + ".",
      ...["wss://", "ssh://"].map(
        (s) => s + domain("vps", "somewhere", "zone"),
      ),
      ...["ai", "co", "me"].map((end) => "Open " + domain("somewhere", end)),
      // Alone, these endings are also the names of properties.
      ...["app", "page"].map((end) => `"${domain("ducky", "somewhere", end)}"`),
      // The name in front of one that only counts alone.
      "https://" + domain("other", "github", "com"),
      "https://" + domain("notexample", "com"),
    ],
    good: [
      ...[
        "https://ducky.example.com/a",
        "me@example.org",
        "http://sample.test",
      ],
      ...["https://GitHub.com/a/b", "https://app.asana.com/0/1", "data.net()"],
      ...["= project.services.app;", '"com.example.app"'],
      ...["page", "online", "network", "internal"].map(
        (name) => `(demo.${name});`,
      ),
    ],
  },
};

for (const [what, { bad, good }] of Object.entries(rules))
  test(`The check finds ${what}, and never shows it`, () => {
    const w = world();
    w.write("docs/good.md", good.join("\n"));
    assert.deepEqual(w.run(), { status: 0, lines: [] });
    w.write("docs/bad.md", ["Title", ...bad].join("\n"));
    assert.deepEqual(w.run(), {
      status: 1,
      lines: bad.map((_, i) => `docs/bad.md:${i + 2} has ${what}`),
    });
  });

test("The private words come from a file of this Mac, which can be absent", () => {
  const w = world();
  w.write("a.md", "# One\nSecret Name\nthree");
  assert.deepEqual(w.run(), { status: 0, lines: [] });
  w.words("# Mine\n\n  secret name  \n");
  assert.deepEqual(w.run(), {
    status: 1,
    lines: ["a.md:2 has a private word"],
  });
  w.words("# One\n\n");
  assert.deepEqual(w.run(), { status: 0, lines: [] });
  // A path would show the word.
  w.words("wanda");
  w.write("notes/Wanda/list.md", "Nothing");
  assert.deepEqual(w.run(), {
    status: 1,
    lines: ["The name of a file has a private word."],
  });
});

test("Private words that cannot be read are a failure", () => {
  const w = world();
  mkdirSync(join(w.home, ".ducky/private-words"), { recursive: true });
  assert.deepEqual(w.run(), {
    status: 1,
    lines: ["Ducky cannot read ~/.ducky/private-words."],
  });
});

test("The check reads only what the project has", () => {
  const w = world();
  const bad = "/Users/" + "bob";
  for (const name of [
    ...[".git", "specs/a.md", ".claude/settings.local.json", ".env"],
    ...["node_modules/a/index.js", "browser/node_modules/a.js"],
    ...["proofs/output/a.txt", "dist/index.html"],
  ])
    w.write(name, bad);
  w.write("logo.png", Buffer.from([0, ...Buffer.from(bad)]));
  symlinkSync(join(w.app, "specs/a.md"), join(w.app, "link.md"));
  const funding = "https://" + domain("somewhere", "org");
  w.write("package-lock.json", `{\n"url": "${funding}"\n}`);
  assert.deepEqual(w.run(), { status: 0, lines: [] });
  w.write("package-lock.json", `{\n"resolved": "${funding}"\n}`);
  w.write("proofs/outputs.md", bad);
  assert.deepEqual(w.run().lines, [
    "package-lock.json:2 has a domain that is not in the list of scripts/private.mjs",
    "proofs/outputs.md:1 has a home folder",
  ]);
});

test("The project has nothing of its owner", () => {
  assert.deepEqual(problemsIn(root), []);
});

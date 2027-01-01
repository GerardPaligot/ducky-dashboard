import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error The scripts have no types.
import { chooseProofs, prepare } from "./choose-proofs.mjs";

// An invented page with its proofs. `Card` has a text of `plans`, `Shelf` has neither a
// text nor a name of a proof, and only the service uses `rules`. `plans` also looks for
// "shelf", which is too short to say something.
const files: Record<string, string> = {
  "browser/main.tsx": `import "./pages/Home.tsx";`,
  "browser/pages/Home.tsx": `
    import { Card } from "../components/Card.tsx";
    import { Shelf } from "../components/Shelf.tsx";
    import { Notice } from "../components/Notice.tsx";
    import { NoticeList } from "../components/NoticeList.tsx";
    import { useBell } from "../lib/useBell.ts";
    import { team } from "../lib/team.ts";`,
  "browser/components/Card.tsx": `
    import { Shelf } from "./Shelf.tsx";
    import { type Color } from "../lib/colors.ts";
    import type { Tone } from "../lib/tones.ts";
    <p className="card">Open the plan</p>`,
  "browser/components/Shelf.tsx": `
    import { widthOf } from "../lib/width.ts";
    <i className="shelf" />`,
  "browser/components/Notice.tsx": `<p className="bubble">New</p>`,
  "browser/components/NoticeList.tsx": `<p className="bubbles">New</p>`,
  "browser/lib/team.ts": "export const team = 1;",
  "browser/lib/tones.ts": "export type Tone = string;",
  "browser/lib/useBell.ts": "export const useBell = () => 1;",
  "browser/lib/width.ts": "export const widthOf = () => 1;",
  "browser/lib/colors.ts": "export type Color = string;",
  "browser/styles/card.css": ".card { color: red; }",
  "browser/styles/lonely.css": ".lonely { color: red; }",
  "browser/styles/base.css": "/* Open the plan */ p { color: red; }",
  "browser/styles/index.css": `/* Open the plan */
@import "./base.css";

@import "./card.css";
@import "./lonely.css";
`,
  "browser/public/sw.js": "",
  "browser/demo/images/plant.svg": "",
  "shared/rules.ts": "export const limit = 3;",
  "server/plans.ts": `import { limit } from "../shared/rules.ts";`,
  "proofs/away.mjs": `import { page } from "./lib/page.mjs";`,
  "proofs/notices.mjs": `import { page } from "./lib/page.mjs";`,
  "proofs/bell-rings.mjs": "",
  "proofs/team-steps.mjs": "",
  "proofs/plans.mjs": `
    import { tools } from "./lib/plans.mjs";
    getByText("shelf");
    getByText("Open the plan");`,
  "proofs/lib/page.mjs": "export const page = 1;",
  "proofs/lib/plans.mjs": `import { page } from "./page.mjs";`,
  "proofs/lib/lonely.mjs": "export const nothing = 1;",
  "scripts/prove.mjs": "",
  "scripts/lengths.mjs": "",
  "package.json": "",
  "docs/guide.md": "",
};
const prepared = prepare(Object.keys(files), (file: string) => files[file]);
const choose = (...changed: string[]) => {
  const { all, chosen } = chooseProofs(changed, prepared);
  return all ? { all } : Object.fromEntries(chosen);
};

const text = "“Open the plan” in browser/components/Card.tsx";
const cases: [string, string[], object][] = [
  ["a changed proof", ["proofs/plans.mjs"], { plans: "it changed" }],
  [
    "a file that one proof uses",
    ["proofs/lib/plans.mjs"],
    { plans: "it uses proofs/lib/plans.mjs" },
  ],
  [
    "a file that proofs use through another one",
    ["proofs/lib/page.mjs"],
    Object.fromEntries(
      ["away", "notices", "plans"].map((name) => [
        name,
        "it uses proofs/lib/page.mjs",
      ]),
    ),
  ],
  ["a text", ["browser/components/Card.tsx"], { plans: text }],
  [
    "a name",
    ["browser/components/Notice.tsx"],
    { notices: "its name in browser/components/Notice.tsx" },
  ],
  [
    "a name that is a part of the one of the file",
    ["browser/components/NoticeList.tsx"],
    { notices: "its name in browser/components/NoticeList.tsx" },
  ],
  [
    "a name that has the one of the file",
    ["browser/lib/team.ts"],
    { "team-steps": "its name in browser/lib/team.ts" },
  ],
  [
    "a name without the word of a hook",
    ["browser/lib/useBell.ts"],
    { "bell-rings": "its name in browser/lib/useBell.ts" },
  ],
  [
    "the first users of a file without a text",
    ["browser/components/Shelf.tsx"],
    { plans: text + ", with browser/components/Shelf.tsx" },
  ],
  [
    "the users of its users",
    ["browser/lib/width.ts"],
    { plans: text + ", with browser/lib/width.ts" },
  ],
  [
    "a style, with its components",
    ["browser/styles/card.css"],
    { plans: text + ", with browser/styles/card.css" },
  ],
  ["the service", ["server/plans.ts"], { away: "server/plans.ts" }],
  [
    // The page imports them for their types only, which change nothing there.
    "files of types",
    ["browser/lib/colors.ts"],
    { away: "browser/lib/colors.ts" },
  ],
  [
    "a file of types, with the other import",
    ["browser/lib/tones.ts"],
    { away: "browser/lib/tones.ts" },
  ],
  [
    "what only the service has",
    ["shared/rules.ts"],
    { away: "shared/rules.ts" },
  ],
  [
    "several files",
    ["browser/components/Notice.tsx", "docs/guide.md", "proofs/plans.mjs"],
    {
      notices: "its name in browser/components/Notice.tsx",
      plans: "it changed",
    },
  ],
  [
    "what no page shows",
    [
      ...["docs/guide.md", "AGENTS.md", "scripts/lengths.mjs", "LICENSE"],
      ...["server/plans.test.ts", "browser/lib/width.test.ts"],
      "shared/rules.fixture.ts",
      ...[".github/workflows/ci.yml", "deploy/setup.mjs"],
    ],
    {},
  ],
  [
    "deleted files",
    ["proofs/old.mjs", "browser/components/Old.tsx", "shared/old.ts"],
    {},
  ],
  [
    "what starts each proof",
    ["scripts/prove.mjs"],
    { all: "scripts/prove.mjs" },
  ],
  [
    "the list of the styles",
    ["browser/styles/index.css"],
    { all: "browser/styles/index.css" },
  ],
  [
    "a style of every page, also with a text of a proof",
    ["browser/styles/base.css"],
    { all: "browser/styles/base.css" },
  ],
  [
    "the worker of the page",
    ["browser/public/sw.js"],
    { all: "browser/public/sw.js" },
  ],
  [
    "an image",
    ["browser/demo/images/plant.svg"],
    { all: "browser/demo/images/plant.svg" },
  ],
  ["the packages", ["package.json"], { all: "package.json" }],
  ["the start of the page", ["browser/main.tsx"], { all: "browser/main.tsx" }],
  ["an unknown file", ["new.config.js"], { all: "new.config.js" }],
  [
    "a style that no component has",
    ["browser/styles/lonely.css"],
    { all: "browser/styles/lonely.css" },
  ],
  [
    "a file of the proofs that none uses",
    ["proofs/lib/lonely.mjs"],
    { all: "proofs/lib/lonely.mjs" },
  ],
  [
    "one that says nothing, between others",
    ["proofs/plans.mjs", "package.json", "docs/guide.md"],
    { all: "package.json" },
  ],
];

for (const [name, changed, expected] of cases)
  test(`The proofs of ${name}`, () =>
    assert.deepEqual(choose(...changed), expected));

test("A text that many files have says nothing about one of them", () => {
  const parts = Array.from(
    { length: 9 },
    (_, i) => `browser/components/P${i}.tsx`,
  );
  const all: Record<string, string> = {
    ...files,
    ...Object.fromEntries(parts.map((part) => [part, "<p>Open the plan</p>"])),
    "browser/main.tsx": parts
      .map((part) => `import "./${part.slice("browser/".length)}";`)
      .join("\n"),
  };
  const prepared = prepare(Object.keys(all), (file: string) => all[file]);
  assert.deepEqual(chooseProofs([parts[0]], prepared), { all: parts[0] });
});

test("A file that most screens use starts every proof, also with a text of one", () => {
  const withUsers = (count: number) => {
    const parts = Array.from(
      { length: count },
      (_, i) => `browser/components/P${i}.tsx`,
    );
    const all: Record<string, string> = {
      ...files,
      "browser/lib/shade.ts": "export const shade = 1;",
      "browser/components/Frame.tsx": `
        import { shade } from "../lib/shade.ts";
        <p>Open the plan</p>`,
      ...Object.fromEntries(
        parts.map((part) => [part, `import { Frame } from "./Frame.tsx";`]),
      ),
      "browser/main.tsx": parts
        .map((part) => `import "./${part.slice("browser/".length)}";`)
        .join("\n"),
    };
    const prepared = prepare(Object.keys(all), (file: string) => all[file]);
    return (file: string) => chooseProofs([file], prepared).all;
  };
  for (const file of ["browser/components/Frame.tsx", "browser/lib/shade.ts"]) {
    assert.equal(withUsers(20)(file), undefined);
    assert.equal(withUsers(21)(file), file);
  }
});

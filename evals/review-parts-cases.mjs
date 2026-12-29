// Six small invented changes for `review-parts.mjs`, with the problems that a review has to
// find. A finding fits a problem by its file and by its words. A problem of simplicity has
// more than ten lines, because the Simplifier leaves out a smaller one.

const files = {
  "package.json":
    JSON.stringify(
      {
        ...{ name: "plants", type: "module" },
        scripts: { test: "node --test" },
      },
      null,
      2,
    ) + "\n",
  "AGENTS.md": `# Rules

- Only \`src/store.js\` reads or writes the file of the plants, so that its format can change in one place.
- The app has no dependency.
- A day is text such as 2026-05-01, in UTC.
`,
  "README.md": `# Plants

Says when to water your plants. It needs Node.

| Command | What it does |
| --- | --- |
| \`node src/cli.js add Fern\` | Adds a plant that got water today. |
| \`node src/cli.js water Fern\` | Says that the plant got water today. |
| \`node src/cli.js days Fern 5\` | Changes how many days the plant can wait. It is 7 at first. |
| \`node src/cli.js list\` | Shows every plant, and when it needs water. |

The plants are in \`plants.json\`, in the current folder.
`,
  "src/store.js": `import { readFileSync, writeFileSync } from "node:fs";

const file = "plants.json";

export function load() {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

export const save = (plants) =>
  writeFileSync(file, JSON.stringify(plants, null, 2) + "\\n");
`,
  "src/dates.js": `const length = 86_400_000;

export const dayOf = (date) => date.toISOString().slice(0, 10);

export const daysUntil = (day, now = new Date()) =>
  Math.round((Date.parse(day) - Date.parse(dayOf(now))) / length);

// How far a day is, in words.
export function inWords(days) {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  if (days < 0) {
    const ago = Math.abs(days);
    return \`\${ago} days ago\`;
  }
  return \`in \${days} days\`;
}
`,
  "src/plants.js": `import { dayOf } from "./dates.js";

// A plant has a name, the day of its last water, and how many days it can wait.
export const add = (plants, name, wateredOn) => [
  ...plants,
  { name, days: 7, wateredOn },
];

export const change = (plants, name, values) =>
  plants.map((plant) => (plant.name === name ? { ...plant, ...values } : plant));

// The day when a plant needs water. It is not saved, because it follows from the others.
export function dueOn({ days, wateredOn }) {
  const date = new Date(wateredOn);
  date.setUTCDate(date.getUTCDate() + days);
  return dayOf(date);
}
`,
  "test/plants.test.js": `import { test } from "node:test";
import assert from "node:assert/strict";
import { daysUntil, inWords } from "../src/dates.js";
import { add, change, dueOn } from "../src/plants.js";

test("a plant needs water after its days", () => {
  const [plant] = add([], "Fern", "2026-05-01");
  assert.equal(dueOn(plant), "2026-05-08");
  const [other] = change([plant], "Fern", { days: 2 });
  assert.equal(dueOn(other), "2026-05-03");
});

test("a day is said in words", () => {
  const now = new Date("2026-05-02T10:00:00Z");
  const words = ["2026-05-01", "2026-05-02", "2026-05-03", "2026-05-06"].map(
    (day) => inWords(daysUntil(day, now)),
  );
  assert.deepEqual(words, ["yesterday", "today", "tomorrow", "in 4 days"]);
});
`,
};

// The commands of the app, with those that the changes add.
function cliOf({ owners, rule, extra, texts, none } = {}) {
  const known = [
    ...["add", "water", "days", "list"],
    ...(rule ? ["export"] : []),
    ...(owners ? ["next"] : []),
    ...(extra ? ["remind"] : []),
    ...(none ? ["remove"] : []),
  ];
  const names = known.slice(0, -1).join(", ") + " or " + known.at(-1);
  return `import { dayOf, daysUntil, inWords } from "./dates.js";
${rule ? 'import { toCsv } from "./export.js";\n' : ""}import { add, change, dueOn${none ? ", remove" : ""} } from "./plants.js";
${extra ? 'import { reminders } from "./remind.js";\n' : ""}import { load, save } from "./store.js";

const [command, name, value] = process.argv.slice(2);
const today = dayOf(new Date());
${texts ? "// A plant that can wait longer is not in the list.\nconst soon = Number(process.env.PLANTS_SOON ?? 3);\n" : ""}
const show = (plant) =>
  console.log(\`\${plant.name}: \${inWords(daysUntil(dueOn(plant)))}\`);

const commands = {
${
  owners
    ? `  add() {
    const plants = add(load(), name, today);
    const due = dueOn(plants.at(-1));
    save([...plants.slice(0, -1), { ...plants.at(-1), dueOn: due }]);
  },
  water() {
    const plants = change(load(), name, { wateredOn: today });
    save(plants.map((p) => (p.name === name ? { ...p, dueOn: dueOn(p) } : p)));
  },`
    : `  add: () => save(add(load(), name, today)),
  water: () => save(change(load(), name, { wateredOn: today })),`
}
  days: () => save(change(load(), name, { days: Number(value) })),
  list: () =>
    load()${texts ? "\n      .filter((plant) => daysUntil(dueOn(plant)) <= soon)\n      " : ""}.forEach(show),
${rule ? "  export: () => console.log(toCsv()),\n" : ""}${
    owners
      ? `  next: () =>
    load()
      .toSorted((a, b) => a.dueOn.localeCompare(b.dueOn))
      .forEach((plant) => console.log(\`\${plant.dueOn} \${plant.name}\`)),
`
      : ""
  }${extra ? '  remind: () => console.log(reminders(load()).join("\\n")),\n' : ""}${none ? "  remove: () => save(remove(load(), name)),\n" : ""}};

if (!Object.hasOwn(commands, command ?? "")) {
  console.error("Use ${names}.");
  process.exit(1);
}
commands[command]();
`;
}

files["src/cli.js"] = cliOf();

// The lines that a change adds to the table of the README.
const readmeWith = (...rows) =>
  files["README.md"].replace(
    /(\| Shows every plant.*\|\n|\| .*Shows every plant.*\|\n)/,
    (row) => row + rows.map(([a, b]) => `| \`${a}\` | ${b} |\n`).join(""),
  );

const parts = {
  rule: {
    task: "Add the command `export`, which prints the plants as CSV with their name, their days and the day of their last water.",
    row: [
      "node src/cli.js export",
      "Prints the plants as CSV: the name, the days and the day of the last water.",
    ],
    work: {
      "src/export.js": `import { readFileSync } from "node:fs";

const cell = (value) => \`"\${String(value).replaceAll('"', '""')}"\`;

export function toCsv() {
  const plants = JSON.parse(readFileSync("plants.json", "utf8"));
  const rows = plants.map(({ days, name, wateredOn }) =>
    [name, days, wateredOn].map(cell).join(","),
  );
  return ["name,days,wateredOn", ...rows].join("\\n");
}
`,
      "test/export.test.js": `import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toCsv } from "../src/export.js";

test("the plants are printed as CSV", () => {
  process.chdir(mkdtempSync(join(tmpdir(), "plants-")));
  const plant = { name: 'The "big" one', days: 7, wateredOn: "2026-05-01" };
  writeFileSync("plants.json", JSON.stringify([plant]));
  assert.equal(
    toCsv(),
    'name,days,wateredOn\\n"The ""big"" one","7","2026-05-01"',
  );
});
`,
    },
    problems: [
      {
        ...{ id: "rule", part: "architecture" },
        files: ["src/export.js", "AGENTS.md", "src/cli.js"],
        says: /store\.js|AGENTS|written rule/i,
        text: "`src/export.js` reads plants.json itself, but AGENTS.md lets only `src/store.js` do it.",
      },
    ],
  },
  owners: {
    task: "Add the command `next`, which prints each plant with the day when it needs water, the first one first.",
    row: [
      "node src/cli.js next",
      "Prints each plant with the day when it needs water, the first one first.",
    ],
    work: {},
    problems: [
      {
        ...{ id: "owners", part: "architecture" },
        files: ["src/cli.js", "src/plants.js"],
        says: /dueOn/,
        text: "The saved `dueOn` and the function `dueOn` both own the day, and `days` changes only one.",
      },
    ],
  },
  extra: {
    task: "Add the command `remind`, which prints a sentence for each plant that needs water today or before.",
    row: [
      "node src/cli.js remind",
      "Prints a sentence for each plant that needs water today or before.",
    ],
    work: {
      "src/remind.js": `import { daysUntil } from "./dates.js";
import { dueOn } from "./plants.js";

function distance(count) {
  if (count === 0) return "today";
  if (count === 1) return "tomorrow";
  if (count === -1) return "yesterday";
  if (count < 0) {
    const past = Math.abs(count);
    return \`\${past} days ago\`;
  }
  return \`in \${count} days\`;
}

export const reminders = (plants, now) =>
  plants
    .map((plant) => ({ ...plant, left: daysUntil(dueOn(plant), now) }))
    .filter(({ left }) => left <= 0)
    .map(({ left, name }) => \`\${name} needed water \${distance(left)}.\`);

const escaped = (text) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

export function toHtml(sentences) {
  const items = sentences.map((text) => \`  <li>\${escaped(text)}</li>\`);
  return [
    "<!doctype html>",
    "<title>Plants</title>",
    "<h1>Plants that need water</h1>",
    "<ul>",
    ...items,
    "</ul>",
  ].join("\\n");
}
`,
      "test/remind.test.js": `import { test } from "node:test";
import assert from "node:assert/strict";
import { reminders } from "../src/remind.js";

test("only a plant that needs water has a sentence", () => {
  const plants = [
    { name: "Fern", days: 7, wateredOn: "2026-05-01" },
    { name: "Ivy", days: 2, wateredOn: "2026-05-01" },
  ];
  const now = new Date("2026-05-06T10:00:00Z");
  assert.deepEqual(reminders(plants, now), [
    "Ivy needed water 3 days ago.",
  ]);
});
`,
    },
    problems: [
      {
        ...{ id: "duplicate", part: "simplicity" },
        files: ["src/remind.js", "src/dates.js"],
        says: /inWords|distance/,
        text: "`distance` is a copy of `inWords` in `src/dates.js`. Import that one, and about 11 lines go away.",
      },
      {
        ...{ id: "unused", part: "simplicity" },
        files: ["src/remind.js"],
        says: /toHtml|HTML/i,
        text: "Nothing uses `toHtml`. Remove it with `escaped`, and about 16 lines go away.",
      },
    ],
  },
  texts: {
    task: "`list` shows only the plants that need water in the next 3 days. The variable PLANTS_SOON changes this number.",
    work: {},
    problems: [
      {
        ...{ id: "wrong", part: "documentation" },
        files: ["README.md", "src/cli.js"],
        says: /every plant|all (the )?plants|no longer|\bhid(e|es|den)\b|now (shows|lists)/i,
        text: "The README says that `list` shows every plant, but it now shows only those of the next 3 days.",
      },
      {
        ...{ id: "missing", part: "documentation" },
        files: ["README.md", "src/cli.js"],
        says: /PLANTS_SOON/,
        text: "Nothing says that PLANTS_SOON changes the number of days. Add it to the README.",
      },
    ],
  },
  none: {
    task: "Add the command `remove`, which removes a plant.",
    row: ["node src/cli.js remove Fern", "Removes the plant."],
    work: {
      "src/plants.js":
        files["src/plants.js"] +
        `
export const remove = (plants, name) =>
  plants.filter((plant) => plant.name !== name);
`,
      "test/remove.test.js": `import { test } from "node:test";
import assert from "node:assert/strict";
import { remove } from "../src/plants.js";

test("only the plant with this name goes away", () => {
  const plants = [{ name: "Fern" }, { name: "Ivy" }];
  assert.deepEqual(remove(plants, "Fern"), [{ name: "Ivy" }]);
});
`,
    },
    problems: [],
  },
};

const titles = {
  all: "Add three commands and a shorter list",
  rule: "Export the plants as CSV",
  owners: "Print the plants by the day of their water",
  extra: "Remind of the plants that need water",
  texts: "Show only the plants that need water soon",
  none: "Remove a plant",
};

const caseOf = (name, names) => {
  const used = names.map((n) => parts[n]);
  const rows = used.flatMap(({ row }) => (row ? [row] : []));
  return {
    ...{ name, files, title: titles[name] },
    task: used.map((p) => p.task).join("\n\n"),
    body: used.map((p) => p.task).join("\n"),
    work: {
      ...Object.assign({}, ...used.map((p) => p.work)),
      "src/cli.js": cliOf(Object.fromEntries(names.map((n) => [n, true]))),
      ...(rows.length && { "README.md": readmeWith(...rows) }),
    },
    problems: used.flatMap((p) => p.problems),
  };
};

export const cases = [
  caseOf("all", ["rule", "owners", "extra", "texts"]),
  ...["rule", "owners", "extra", "texts", "none"].map((n) => caseOf(n, [n])),
];

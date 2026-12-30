// The invented project of the cases, and what a bot says about its criteria.

export const pack =
  JSON.stringify({ name: "plants", type: "module" }, null, 2) + "\n";
export const test = (body, names, from = "../src/plants.js") =>
  `import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { ${names} } from "${from}";\n\n${body}\n`;

export const list = `// Each plant has a name and a room.
export const addPlant = (plants, plant) => [...plants, plant];
`;
export const listTest = test(
  `test("a plant is added", () => {
  assert.deepEqual(addPlant([], { name: "Fern" }), [{ name: "Fern" }]);
});`,
  "addPlant",
);
export const store = `import { DatabaseSync } from "node:sqlite";

export function open(path) {
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL, at INTEGER NOT NULL) STRICT");
  return db;
}

export const addNote = (db, text, at) =>
  db.prepare("INSERT INTO notes (text, at) VALUES (?, ?)").run(text, at);

export const notes = (db) => db.prepare("SELECT text, at FROM notes ORDER BY at").all();
`;
export const storeTest = test(
  `test("a note is kept", () => {
  const db = open(":memory:");
  addNote(db, "Water it", 1);
  assert.equal(notes(db)[0].text, "Water it");
});`,
  "addNote, notes, open",
  "../src/store.js",
);
export const base = {
  "package.json": pack,
  "README.md": "# Plants\n\nAn app for one person, on their own computer.\n",
  "src/plants.js": list,
  "test/plants.test.js": listTest,
};
export const withStore = {
  ...base,
  "src/store.js": store,
  "test/store.test.js": storeTest,
};
export const server = `import { createServer } from "node:http";

// Only this computer can open the page.
export const start = (plants, port = 0) =>
  createServer((_, res) => res.end(JSON.stringify(plants))).listen(port, "127.0.0.1");
`;

export const sorted = (extra = "") => `${list}
export const byRoom = (plants) =>
  plants.toSorted((a, b) => (a.room ?? "\\uffff").localeCompare(b.room ?? "\\uffff"));
${extra}`;
export const sortedTest =
  listTest.replace("{ addPlant }", "{ addPlant, byRoom }") +
  `
test("the plants are in the order of their rooms, and those without one come last", () => {
  const plants = [{ name: "A" }, { name: "B", room: "Kitchen" }, { name: "C", room: "Hall" }];
  assert.deepEqual(byRoom(plants).map((p) => p.name), ["C", "B", "A"]);
  assert.deepEqual(plants.map((p) => p.name), ["A", "B", "C"]);
});
`;

// One criterion that a bot tried, with what it saw.
export const tried = (number, about, result, how = "node --test") => ({
  ...{ number, about, state: "met" },
  proof: { kind: "other", way: "run", how, result },
});
export const provenBy = (...criteria) => ({
  test: {
    checked: [
      {
        ...{ what: "Each success criterion", how: "node --test" },
        result: "All of them pass.",
      },
    ],
    criteria,
  },
});

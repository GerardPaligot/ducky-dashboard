import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";

const session = new Map<string, string>();
// `Object.keys` of the real one gives its names.
const sessionStorage = new Proxy(
  {
    getItem: (name: string) => session.get(name) ?? null,
    setItem: (name: string, value: string) => void session.set(name, value),
    removeItem: (name: string) => void session.delete(name),
  },
  {
    ownKeys: () => [...session.keys()],
    getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
  },
);
Object.assign(globalThis, {
  location: { hostname: "127.0.0.1", search: "" },
  sessionStorage,
});

type Forms = typeof import("./forms.ts");

const forms: Forms = await import("./forms.ts");

// The same file once more, as after a reload of the page.
const reloaded = async (n: number): Promise<Forms> =>
  import(`./forms.ts?reload=${n}`);

const nothing: Snapshot = { agents: [], errors: {}, prs: [], tasks: [] };

const recorded = (requestId: string, status: Assignment["status"]) =>
  ({ ...nothing, assignments: [{ requestId, status }] }) as Snapshot;

// What a dialog has on screen when it opens.
function open(
  form: string,
  data = nothing,
  { isUnsure = false, from = forms } = {},
) {
  const { FormContext, openForm, useKept } = from;
  openForm(form, data, isUnsure);
  let shown!: {
    bot: string;
    choose: (bot: string) => void;
    requestId: string;
    text: string;
    write: (text: string) => void;
  };
  function Dialog() {
    const [bot, choose] = useKept("bot", "Builder");
    const [text, write] = useKept("text", "", { text: true });
    const [requestId] = useKept("requestId", () => crypto.randomUUID(), {
      text: true,
    });
    shown = { bot, choose, requestId, text, write };
    return null;
  }
  renderToString(
    createElement(FormContext, { value: form }, createElement(Dialog)),
  );
  return shown;
}

test("a form that opens again has what the owner chose and wrote", () => {
  const first = open("launch");
  first.choose("Checker");
  first.write("Look at the names.");
  const again = open("launch");
  assert.deepEqual(
    [again.bot, again.text, again.requestId],
    ["Checker", "Look at the names.", first.requestId],
  );
  // Another form knows nothing of it.
  assert.deepEqual([open("other").bot, open("other").text], ["Builder", ""]);
});

test("a success or a cancel forgets the form and its ID", () => {
  const first = open("sent");
  first.choose("Checker");
  first.write("Look at the names.");
  forms.dropForm("sent");
  const next = open("sent");
  assert.deepEqual([next.bot, next.text], ["Builder", ""]);
  assert.notEqual(next.requestId, first.requestId);
});

test("a reload keeps the text and the ID, and not a choice", async () => {
  const first = open("reload");
  first.choose("Checker");
  first.write("Look at the names.");
  const again = open("reload", nothing, { from: await reloaded(1) });
  assert.deepEqual(
    [again.bot, again.text, again.requestId],
    ["Builder", "Look at the names.", first.requestId],
  );
});

test("a form whose action happened before a reload is empty", async () => {
  const from = await reloaded(2);
  for (const [name, known] of [
    ["launch", (id: string) => recorded(id, "started")],
    [
      "terminal",
      (id: string) => {
        const known = recorded(id, "uncertain");
        Object.assign(known.assignments![0], { terminal: true });
        return known;
      },
    ],
    [
      "plan",
      (id: string) =>
        ({ ...nothing, plans: { paused: false, list: [{ id }] } }) as never,
    ],
    ["chat", (id: string) => ({ ...nothing, chats: [{ id }] }) as never],
  ] as const) {
    const first = open("happened " + name);
    first.write("Look at the names.");
    const next = open("happened " + name, known(first.requestId), { from });
    assert.equal(next.text, "", name);
    assert.notEqual(next.requestId, first.requestId, name);
  }
});

test("a start that still runs after a reload keeps its ID, so that it cannot start twice", async () => {
  const from = await reloaded(3);
  const first = open("pending");
  first.write("Look at the names.");
  const next = open("pending", recorded(first.requestId, "pending"), { from });
  assert.equal(next.requestId, first.requestId);
  assert.equal(next.text, "Look at the names.");
  // It failed since, and Ducky refuses its ID for ever.
  const failed = open("pending", recorded(first.requestId, "failed"), { from });
  assert.notEqual(failed.requestId, first.requestId);
});

test("a cancel keeps the form and its ID while its start is not confirmed", () => {
  const first = open("cancel");
  first.write("Look at the names.");
  const known = recorded(first.requestId, "uncertain");
  open("cancel", known, { isUnsure: true });
  forms.closeForm("cancel", true);
  const again = open("cancel", known, { isUnsure: true });
  assert.equal(again.requestId, first.requestId);
  assert.equal(again.text, "Look at the names.");
  forms.closeForm("cancel", false);
  assert.equal(open("cancel").text, "");
});

test("a start that Ducky could not confirm gets a new ID, unless only the old one can tell", () => {
  for (const status of ["uncertain", "failed"] as const) {
    const first = open(status);
    first.write("Look at the names.");
    const known = recorded(first.requestId, status);
    const same = open(status, known, { isUnsure: true });
    assert.equal(same.requestId, first.requestId);
    const next = open(status, known);
    assert.notEqual(next.requestId, first.requestId);
    assert.equal(next.text, "Look at the names.");
  }
});

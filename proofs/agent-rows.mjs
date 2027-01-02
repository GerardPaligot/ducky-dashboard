import assert from "node:assert/strict";
import { nameLimit } from "../shared/schema/bots.ts";
import { bot } from "./lib/bots.mjs";
import { prove } from "./lib/demo.mjs";
import { answerProject } from "./lib/server.mjs";

const paseo = "Open in Paseo";
const orca = "Open in Orca";
const long = " with " + "restoration".repeat(12) + " of a tab";
const longName = ("Helper of the " + "night".repeat(20)).slice(0, nameLimit);
const helper = bot("p1", longName);
const note = "Ducky could not read the worktree of this agent.";
const unsent = {
  repository: "example/android",
  branch: "topic",
  base: "develop",
  files: 2,
  draft: false,
};

// The agents of the task: the title, the status, the button and the text under the row.
const sessions = [
  { title: "Plain agent", kind: "working", status: "Working" },
  { title: "Paseo agent", kind: "working", status: "Working", link: paseo },
  {
    title: "Orca agent",
    kind: "answer",
    status: "Needs an answer",
    link: orca,
  },
  {
    title: "Long title" + long,
    kind: "unread",
    status: "To read",
    link: paseo,
  },
  { title: "Other title" + long, kind: "pull", status: "PR #12345 open" },
  {
    title: "Bot agent",
    kind: "followed",
    status: "In a workflow",
    link: paseo,
  },
  {
    title: "Sender",
    kind: "not-pushed",
    status: "Not pushed",
    under: "Open PR",
  },
  { title: "Unchecked", kind: "unchecked", status: "Not checked", under: note },
  { title: "Finished alone", kind: "finished", status: "Finished" },
  { title: "Finished one", kind: "finished", status: "Finished", link: paseo },
  { title: "Finished two", kind: "finished", status: "Finished", link: orca },
];
const agents = sessions.map(({ title, kind, link, under }) => ({
  id: title.slice(0, 12) + title.length,
  orchestrator: link === orca ? "orca" : "paseo",
  canStop: false,
  canOpen: link === orca,
  url: link === paseo ? "paseo://h/local/agent/sample" : undefined,
  title,
  provider: "codex",
  status: kind === "working" ? "running" : "done",
  updatedAt: "2026-01-01T00:00:00Z",
  progress: { kind, prNumber: 12345, note: under === note ? note : undefined },
  unsent: under === "Open PR" ? unsent : undefined,
  taskLinks: [{ taskId: "123", via: "agent" }],
}));

// The box of an area without its padding.
async function inside(area) {
  const box = await area.boundingBox();
  const [left, across] = await area.evaluate((el) => {
    const { paddingLeft, paddingRight } = getComputedStyle(el);
    return [parseFloat(paddingLeft), parseFloat(paddingRight)];
  });
  return { ...box, x: box.x + left, width: box.width - left - across };
}

const short = (title) => title.replace(long, "");
const right = (box) => box.x + box.width;
const bottom = (box) => box.y + box.height;
const meet = (a, b) =>
  a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);

// Whether a text, or something around it, is wider than the room it has.
const isCut = (text) =>
  text.evaluate((el) => {
    for (; el; el = el.parentElement)
      if (el.clientWidth && el.scrollWidth > el.clientWidth) return true;
    return false;
  });

const lineCount = (text) =>
  text.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()];
    return new Set(rects.map((rect) => Math.round(rect.bottom))).size;
  });

// The width of each line that the owner sees in an empty area, from its pixels.
async function linesIn(page, clip) {
  const picture = await page.screenshot({ clip });
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes]));
    const { width, height } = image;
    const canvas = new OffscreenCanvas(width, height).getContext("2d");
    canvas.drawImage(image, 0, 0);
    const { buffer } = canvas.getImageData(0, 0, width, height).data;
    const pixels = new Uint32Array(buffer);
    return Array.from({ length: height }, (_, y) => {
      const row = pixels.subarray(y * width, (y + 1) * width);
      return row.filter((pixel) => pixel !== pixels[0]).length;
    }).filter(Boolean);
  }, picture.toString("base64"));
}

await prove(async (tools) => {
  const { page, base, dialog, openLine, shot, fits } = tools;
  const { synthetic, scoped, projectId } = await answerProject(page);
  synthetic.agents = scoped.agents = agents;
  synthetic.bots.push(helper);
  synthetic.assignments = scoped.assignments = [
    {
      requestId: crypto.randomUUID(),
      projectId,
      taskId: "123",
      agentId: agents.find((a) => a.title === "Bot agent").id,
      botId: helper.id,
      profile: "auto",
      provider: "codex",
      status: "started",
      createdAt: "2026-01-01T00:00:00Z",
    },
  ];
  const sent = [];
  await page.route("**/api/page/act", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  const list = dialog.getByRole("region", { name: "Agents", exact: true });
  const text = (value) => list.getByText(value, { exact: true });
  const rowOf = (title) =>
    list
      .getByRole("button")
      .filter({ has: page.getByText(title, { exact: true }) });
  const links = list.getByText(/^Open in /);
  const problems = [];
  const check = (passed, problem) => passed || problems.push(problem);

  // Each agent from top to bottom, with the box of each thing that it shows.
  async function layout(width) {
    const shown = [];
    for (const { title, status, link, under } of sessions) {
      const row = rowOf(title);
      const parts = {
        title: text(title),
        details: row.getByText(/^codex · /),
        status: row.getByText(status, { exact: true }),
        ...(under && { under: text(under) }),
      };
      const boxes = {};
      for (const [name, part] of Object.entries(parts)) {
        boxes[name] = await part.boundingBox();
        check(
          !(await isCut(part)),
          `${width}: ${name} of ${short(title)} is cut`,
        );
      }
      if (title.endsWith(long))
        check((await lineCount(parts.title)) > 1, `${width}: long title`);
      if (title === "Bot agent")
        check((await lineCount(parts.details)) > 1, `${width}: long name`);
      shown.push({ title, link, boxes, finished: status === "Finished" });
    }
    shown.sort((a, b) => a.boxes.title.y - b.boxes.title.y);
    const linked = shown.filter((agent) => agent.link);
    assert.deepEqual(
      (await links.allInnerTexts()).map((label) => label.trim()),
      linked.map((agent) => agent.link),
    );
    for (const [n, agent] of linked.entries())
      agent.boxes.button = await links.nth(n).boundingBox();
    return shown;
  }

  await page.goto(base + "/#projects/" + projectId + "/tasks/123");
  await openLine("Agents");
  await list.getByText(/^Finished \d/).click();
  // The row under the pointer has another color.
  await page.mouse.move(0, 0);
  for (const width of [1500, 760, 600, 390]) {
    // High enough for every agent.
    await page.setViewportSize({ width, height: 2000 });
    const area = await inside(list);
    const shown = await layout(width);
    const starts = new Set(shown.map((agent) => agent.boxes.status.x));
    check(starts.size === 1, `${width}: statuses start at ${[...starts]}`);
    const boxes = shown.flatMap((agent) =>
      Object.entries(agent.boxes).map(([name, box]) => ({
        name: name + " of " + short(agent.title),
        ...box,
      })),
    );
    for (const [n, box] of boxes.entries()) {
      check(
        box.x >= area.x && right(box) <= right(area),
        `${width}: ${box.name} leaves the list`,
      );
      for (const other of boxes.slice(n + 1))
        check(!meet(box, other), `${width}: ${box.name} meets ${other.name}`);
    }
    for (const [n, agent] of shown.entries()) {
      const next = shown[n + 1];
      // The title of the finished agents is between the two groups.
      if (!next || next.finished !== agent.finished) continue;
      const top = Math.ceil(
        Math.max(...Object.values(agent.boxes).map(bottom)),
      );
      const end = Math.min(...Object.values(next.boxes).map((box) => box.y));
      const gap = { ...area, y: top, height: Math.floor(end) - top };
      const lines = await linesIn(page, gap);
      check(
        lines.length === 1 && lines[0] === area.width,
        `${width}: lines of ${lines} px on ${area.width} under ${short(agent.title)}`,
      );
    }
    check(await fits(dialog), `${width}: the panel overflows`);
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await shot(width + "-" + theme);
    }
  }
  assert.deepEqual(problems, []);

  // The button opens the desktop app, and the row opens the agent in Ducky.
  for (const link of await links.all())
    assert(await link.evaluate((el) => !el.parentElement.closest("button")));
  const address = page.url();
  await links.filter({ hasText: orca }).first().click();
  await page.getByText("Opened in Orca").waitFor();
  const { id } = agents.find((a) => a.title === "Orca agent");
  assert.deepEqual(sent, [{ type: "open", id }]);
  assert.equal(page.url(), address);
  await rowOf("Orca agent").click();
  await dialog.getByRole("heading", { name: "Orca agent" }).waitFor();
  assert.equal(sent.length, 1);
});

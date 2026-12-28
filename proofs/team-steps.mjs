import assert from "node:assert/strict";
import { withServices } from "../shared/services.ts";
import { bot } from "./lib/bots.mjs";
import { prove } from "./lib/demo.mjs";
import { readable } from "./lib/steps.mjs";
import { useTheme } from "./lib/views.mjs";

const root = "/work/app";
const projectId = crypto.randomUUID();
// 60 characters is the longest name that Ducky accepts.
const long = (n) =>
  `Careful reviewer of accessibility and internationalization ${n}`;
const oneWord = "Accessibility".repeat(5).slice(0, 60);
assert.equal(long(1).length, 60);

const usual = {
  coder: "Implementer",
  chief: "Chief of Staff",
  architect: "Architect",
  reviewers: [
    ...["Reviewer", "Security reviewer", "Tester", "Performance reviewer"],
    ...["Accessibility reviewer", "Docs", "Internationalization"],
  ],
};
const longest = {
  coder: long(8),
  chief: long(9),
  architect: long(0),
  reviewers: [1, 2, 3, 4, 5, 6, 7].map(long),
};
const words = {
  ...usual,
  coder: oneWord,
  reviewers: [oneWord, ...usual.reviewers.slice(1)],
};

const teams = [
  ["usual", usual],
  ["longest", longest],
  // This word is wider than a phone.
  ["one-word", words, { cut: true }],
];
const sizes = [
  ["computer", { width: 1440, height: 1000 }],
  ["tablet", { width: 768, height: 1000 }],
  ["phone", { width: 390, height: 844 }],
];

// The longest workflow: a review in Ducky, seven reviewers, a final check and a merge by
// Ducky.
await prove(async (tools) => {
  const { page, base, map, dialog, button, field, mate, adjust, shot, fits } =
    tools;
  const server = { bots: [], plans: [], posts: [] };
  const task = {
    ...{ id: "42", title: "Sample task", url: "" },
    projects: [{ id: "7", name: "Backlog" }],
  };
  const other = { ...task, id: "43", title: "Another task" };
  const since = "2026-01-01T00:00:00.000Z";
  const overview = () => {
    const [coder, chief, , ...reviewers] = server.bots;
    return {
      ...{ agents: [], prs: [], issues: [], errors: {}, csrf: "proof" },
      ...{ tasks: [task, other], bots: server.bots },
      projects: [
        withServices({
          ...{ id: projectId, name: "Backlog", repository: "example/app" },
          ...{ sourceId: root, workspaceId: root, workspaceName: "Base" },
          tasks: { tracker: "asana", kind: "project", id: "7" },
        }),
      ],
      plans: { paused: false, list: server.plans },
      workflows: {
        ...{ runs: [], answering: [] },
        saved: [
          {
            ...{ sourceId: root, on: true, openPR: true, fix: "author" },
            ...{ review: reviewers.map((b) => b.id), final: chief.id },
            conflicts: coder.id,
          },
        ],
        places: [{ sourceId: root, in: "ducky", summary: true }],
        merging: [{ sourceId: root, by: "lead", since, guarded: [] }],
      },
      sources: [
        {
          ...{ id: root, name: "App", repository: "example/app" },
          ...{ orchestrators: ["paseo"], canStart: true },
          ...{ workspaceCount: 1, workspaces: [{ id: root, name: "Base" }] },
        },
      ],
    };
  };
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === "POST") {
      server.posts.push([pathname, request.postDataJSON()]);
      return route.fulfill({ json: { ok: true } });
    }
    const answers = [
      [pathname === "/api/models", []],
      [
        pathname === "/api/accounts",
        {
          accounts: [{ id: "one", name: "One", usable: true }],
          sourceId: root,
        },
      ],
      [
        pathname.endsWith("/start"),
        { commit: "a".repeat(40), latest: true, base: "trunk" },
      ],
      [pathname.includes("/tasks/"), { task, prs: [] }],
      [true, overview()],
    ];
    return route.fulfill({ json: answers.find(([asked]) => asked)[1] });
  });

  const steps = dialog.getByRole("list", { name: "Next steps" });
  const design = dialog.getByRole("list", { name: "Design" });
  const visit = async (address = `projects/${projectId}/tasks/42`) => {
    await page.goto("about:blank");
    await page.goto(base + "/#" + address);
    await page.evaluate(() => document.fonts.ready);
  };
  const open = async (names) => {
    server.plans = [];
    server.bots = [
      bot(root, names.coder),
      bot(root, names.chief, { kind: "chief" }),
      bot(root, names.architect, { kind: "architect" }),
      ...names.reviewers.map((name) => bot(root, name, { kind: "reviewer" })),
    ];
    await visit();
    await button("New agent").click();
    await mate(names.coder).check();
    await steps.waitFor();
  };
  // Looks at a list at each size, in both themes.
  const look = async (list, name, options) => {
    for (const [size, viewport] of sizes) {
      await page.setViewportSize(viewport);
      const title = `${name} on a ${size}`;
      await list.evaluate((el) => el.scrollIntoView({ block: "center" }));
      for (const theme of ["light", "dark"]) {
        await useTheme(page, theme);
        await shot(`${name}-${size}-${theme}`);
      }
      await readable(list, title, size === "phone" ? options : {});
      assert(await fits(dialog), title);
      assert(await fits(page.locator("html")), title);
    }
    await page.setViewportSize(sizes[0][1]);
  };

  for (const [name, names, options] of teams) {
    await open(names);
    assert.equal(await steps.getByRole("listitem").count(), 6);
    const reviewers = steps.getByRole("group", { name: /^Reviewers/ });
    assert.equal(await reviewers.getByRole("checkbox").count(), 7);
    await look(steps, name, options);

    // On a computer, a name has the whole line, and some reviewers are side by side.
    const { height } = await steps.getByText(names.coder).first().boundingBox();
    assert(height < 20, "The name is on several lines.");
    const tops = await reviewers
      .locator(".member")
      .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().top));
    assert(new Set(tops).size < 7, "The reviewers are in one column.");

    // A design comes before the code.
    await dialog.getByRole("switch", { name: "Start with a design" }).check();
    await design.waitFor();
    await look(design, name + "-design", options);
    await dialog.getByRole("switch", { name: "Start with a design" }).uncheck();

    // The order is from top to bottom, also with two more steps.
    await steps.evaluate((list) => {
      for (const text of ["edit and approve", "writes the design"]) {
        const step = list.firstElementChild.cloneNode(true);
        step.querySelector("small").textContent = text;
        list.prepend(step);
      }
    });
    assert.equal(await steps.getByRole("listitem").count(), 8);
    await look(steps, name + "-more", options);
    const ends = await steps.locator("> li").evaluateAll((all) =>
      all.map((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return [top, bottom];
      }),
    );
    for (const [i, [top]] of ends.entries())
      assert(!i || top >= ends[i - 1][1], "A step is beside the one before.");
  }

  // A click or a key leaves one out, and it stays readable.
  await open(usual);
  const first = steps.getByRole("checkbox", { name: "Reviewer", exact: true });
  const last = steps.getByRole("checkbox", { name: usual.chief });
  await first.click();
  assert.equal(await first.isChecked(), false);
  await last.focus();
  await page.keyboard.press("Space");
  assert.equal(await last.isChecked(), false);
  assert(await last.evaluate((el) => el === document.activeElement));
  await look(steps, "left-out");
  await first.focus();
  await page.keyboard.press("Space");
  await last.click();
  assert((await first.isChecked()) && (await last.isChecked()));

  // The same steps for a planned agent: on its card in the task, and in its own panel.
  for (const [name, names, options] of teams) {
    await open(names);
    await adjust();
    await dialog.getByLabel("Start later").check();
    await field("Start when").selectOption({ label: "A task is completed" });
    await field("Task to wait for").selectOption({ label: other.title });
    await look(steps, name + "-plan-form", options);
    server.posts = [];
    await button("Plan " + names.coder).click();
    await dialog.locator(".launch-actions").waitFor({ state: "detached" });
    const [address, { condition, request }] = server.posts[0];
    assert.equal(address, "/api/plans");
    assert.equal(request.workflow.review.length, 7);
    server.plans = [
      {
        ...{ id: request.requestId, title: task.title, awaited: other.title },
        ...{ condition, request, createdAt: since },
        state: { kind: "waiting" },
      },
    ];
    await visit();
    await dialog.getByRole("region", { name: "Planned agent" }).waitFor();
    assert.equal(await steps.getByRole("listitem").count(), 6);
    await look(steps, name + "-planned", options);
    // On a phone, the seven pictures leave the width to the names.
    await page.setViewportSize(sizes[2][1]);
    const { width } = await steps
      .getByText(names.reviewers.at(-1))
      .boundingBox();
    assert(width > 250, "The names of the reviewers have no room.");
    await page.setViewportSize(sizes[0][1]);
    await visit("overview");
    await map.locator(".session.plan .row").click();
    await dialog.getByRole("heading", { name: "Next steps" }).waitFor();
    await look(steps, name + "-plan-panel", options);
  }
});

import { approverOf } from "./workflow.mjs";

// What the proofs of the designs share: the form of a start, and the design of a task.
export function designTools(demo) {
  const { page, base, dialog, map, tabs, newAgent, openMore } = demo;
  // With a scene, the demo begins in a later state.
  const visit = async (hash, scene = "") => {
    await page.goto("about:blank");
    await page.goto(`${base}/?demo=${scene}#${hash}`);
  };
  const recipe = (number, scene) =>
    visit(`projects/recipes/tasks/example%2Frecipes%23${number}`, scene);
  const form = async (task) => {
    await tabs.getByText("Tasks", { exact: false }).first().click();
    await map.getByText(task).click();
    await another();
  };
  const another = async () => {
    await openMore();
    await newAgent.click();
  };
  const approves = approverOf(demo);
  const scale = async () => {
    await approves("Chief of Staff");
    await form("Scale a recipe for more people");
  };
  const toggle = dialog.getByRole("switch", { name: "Start with a design" });
  const line = dialog.getByRole("list", { name: "Design" });
  const people = async () =>
    (await line.getByRole("listitem").allInnerTexts()).map((text) =>
      text.replace(/\s+/g, " ").trim(),
    );
  const known = dialog.getByRole("textbox", { name: /should know\?/ });
  const direction = dialog.getByRole("textbox", { name: /^Which direction/ });
  const panel = dialog.getByRole("region", { name: "Design" });
  const focused = (at) => at.evaluate((el) => el === document.activeElement);
  const sessions = dialog.locator(".session:not(.task-talk *)");
  const marks = dialog.getByRole("tabpanel").locator("mark");
  return {
    ...{ another, approves, direction, focused, form, known, line, marks },
    ...{ panel, people, recipe, scale, sessions, toggle, visit },
  };
}

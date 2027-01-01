import assert from "node:assert/strict";
import { toast } from "./clicks.mjs";
import { useTheme } from "./views.mjs";

// The parts of the page that every step below uses.
export function chatTools({
  page,
  map,
  dialog,
  button,
  narrow,
  wide,
  fits,
  shot,
}) {
  const row = map.getByRole("group", { name: "Conversations" });
  const groups = row.locator(".project-chat");
  const focus = page.locator(":focus");
  // One conversation, by its teammate. Without one, it is the project chat.
  function talk(name) {
    const group = groups.filter({ hasText: name ?? "Project chat" });
    const more = group.getByRole("button", {
      name: name
        ? "Change the conversation with " + name
        : "Change the project chat",
      exact: true,
    });
    const face = group.locator("a, button").first();
    return {
      group,
      more,
      face,
      open: () => face.click(),
      async choose(step) {
        await more.click();
        await group.locator(".menu").getByText(step).click();
        await dialog.waitFor();
      },
    };
  }
  return {
    row,
    groups,
    talk,
    // Where the keyboard goes on from.
    focusOn: (target) => target.and(focus).waitFor(),
    // The same view in both themes, and on a phone.
    async views(title, area = dialog) {
      await shot(title + "-dark");
      await useTheme(page, "light");
      await shot(title + "-light");
      await useTheme(page, "dark");
      await narrow();
      assert(await fits(area), title);
      await shot(title + "-phone");
      await wide();
    },
    says: (text) => dialog.getByText(text).first().waitFor(),
    toast: (text) => toast(page, text),
    start: button("Start conversation"),
    link: button("Link conversation"),
  };
}

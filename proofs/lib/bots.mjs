import { kinds } from "../../shared/schema/kinds.ts";

// A bot as the server lists it. A proof names only what matters to it.
export const bot = (sourceId, name, { settings, ...more } = {}) => ({
  id: crypto.randomUUID(),
  sourceId,
  name,
  picture: "bird",
  kind: "implementer",
  settings: {
    orchestrator: "paseo",
    account: "one",
    provider: "codex",
    ...settings,
  },
  instructions: "",
  comments: false,
  ...more,
});

const names = kinds.map((k) => k.name).join("|");

// The card of a bot. An agent that this bot started has its name too, and
// the title of the agent.
export const mate = (dialog, name) =>
  dialog.getByRole("radio", {
    name: new RegExp(`^${name}( (${names}))?( As planned)?$`),
  });

// Shows the prompts, once the service wrote them for what the form has now.
export async function seePrompts(dialog) {
  await dialog
    .getByRole("button", { name: "See the full prompts", exact: true })
    .click();
  for (const text of [/^Preparing the (next|prompts)/, /^The prompts are not/])
    await dialog
      .locator("pre, small")
      .filter({ hasText: text, visible: true })
      .waitFor({ state: "detached" });
}

// What the form would send, one text for each tab. It then returns to the form.
export async function readPrompt(dialog, tab = "Start") {
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  await seePrompts(dialog);
  await dialog.getByRole("tab", { name: tab, exact: true }).click();
  // The panel of the tab before it can stay for a moment.
  const panel = dialog.getByRole("tabpanel", { name: tab, exact: true });
  const text = await panel.locator("pre").innerText();
  await button("Back").click();
  return text;
}

// Opens Details, unless it opened by itself.
export async function openDetails(dialog) {
  const details = dialog.locator(".launch-details");
  if (!(await details.evaluate((el) => el.open)))
    await details.locator(":scope > summary").click();
}

// A bot as the server lists it. A proof names only what matters to it.
export const bot = (sourceId, name, { settings, ...more } = {}) => ({
  id: crypto.randomUUID(),
  sourceId,
  name,
  picture: "bird",
  job: "auto",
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

// Chooses a bot by its name. The options also say its job.
export async function pick(select, name) {
  const option = select.locator("option", {
    hasText: new RegExp("^" + name + " · "),
  });
  await select.selectOption(await option.first().getAttribute("value"));
}

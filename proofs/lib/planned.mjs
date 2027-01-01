// What the proofs of the planned agents share: the overview of Ducky and the notices.
export function plannedTools({ page, map, nav }) {
  const waiting = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /^Planned agents/ }) });
  const agentRow = (title) =>
    map.locator(".row.agent").filter({ hasText: title });
  const overview = () =>
    nav.getByRole("button", { name: "Overview", exact: true }).click();
  const toast = page.locator(".toast");
  return { agentRow, overview, toast, waiting };
}

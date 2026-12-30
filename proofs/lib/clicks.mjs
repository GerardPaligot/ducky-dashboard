import { later } from "./page.mjs";

// The parts of the page that show an action. What a screen reader hears has the same text as
// a notice, so a proof names the part.

// The short notice of what is done.
export const said = (page, text) =>
  page.locator(".toast").getByText(text).waitFor();

// The same, until it leaves.
export async function toast(page, text) {
  const notice = page.locator(".toast").getByText(text);
  await notice.waitFor();
  await later(notice, { state: "hidden", within: 15000 });
}

// The notice of an action that failed, or that nobody confirmed. It has no timer.
export const missed = (page) => page.locator(".click-notice");

// The same beside its work, or in its form.
export const noteIn = (area) => area.locator(".click-note");

// Shows the form of that action again. This sends nothing.
export const tryAgainIn = (area) =>
  area.getByRole("button", { name: /^Try again: / });
export const tryAgain = (area) => tryAgainIn(area).click();

// The page shows an action just before it sends it, so a proof that reads the request waits.
export async function sends(page, path, act) {
  const answered = page.waitForResponse("**" + path);
  await act();
  await answered;
}

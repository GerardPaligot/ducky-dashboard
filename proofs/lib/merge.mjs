// The card that offers to remove what a merge left.
export const offerOf = (page, name) =>
  page.getByRole("status").filter({ hasText: name + " is merged" });

export const closed = (dialog) => dialog.waitFor({ state: "hidden" });

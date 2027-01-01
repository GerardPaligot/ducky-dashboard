// The images that the agent of a test takes, for the page, the server and the prompt.
import { type Screenshots } from "./schema/screenshots.ts";
import { type Run } from "./schema/workflows.ts";
import { type Snapshot } from "./schema/snapshot.ts";

// In the worktree of the agent.
export const screenshotFolder = "ducky-screenshots";

// Twelve images.
export const mostPairs = 6;

// With those that a final check asked for since.
export const mostKeptPairs = 12;

export const imageLimit = 5 * 1024 * 1024;

// One video for each task, beside the images.
export const videoLimit = 20 * 1024 * 1024;

export const videoSeconds = 30;

// How long they stay after their pull request ended.
export const screenshotDays = 30;

export const screenshotPath = "/api/screenshots/";

// The names of the files say it all, because the longest instructions of a bot must still
// fit in the prompt.
export const screenshotMethod = `If the change is visible, screenshot each changed screen, in the sizes that the project supports, or else wide and phone size, before (base branch) and after, same state and data: ${mostPairs} pairs at most, main first. Leave them unpublished in \`${screenshotFolder}/\` here, emptied first, as PNG or JPEG under 5 MB, like \`1-home-wide-before.png\` and \`1-home-wide-after.png\`, then \`2-home-phone-…\`.`;

// "recipe-list" becomes "Recipe list".
export function titleOf(name: string) {
  const words = name.replace(/[-_\s\p{Cc}]+/gu, " ").trim();
  return words.slice(0, 1).toUpperCase() + words.slice(1, 80) || "Screen";
}

// Where the images of a workflow are: with its pull request, or with itself while it has none.
export const imagesKey = ({
  id,
  pull,
}: Pick<Run, "id"> & Partial<Pick<Run, "pull">>) => pull?.url ?? "run:" + id;

export const screenshotsOf = (
  url: string,
  { screenshots }: Pick<Snapshot, "screenshots">,
): Screenshots | undefined =>
  screenshots?.find((s) => s.url.toLowerCase() === url.toLowerCase());

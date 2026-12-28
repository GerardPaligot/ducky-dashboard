import { type GithubUse } from "../../shared/schema/github.ts";

export const clock = (date: string) =>
  new Date(date).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });

// For a limit that is reached.
export const againAt = ({ until }: Pick<GithubUse, "until">) =>
  until
    ? `Ducky can ask GitHub again at ${clock(until)}.`
    : "GitHub does not say when it ends, so Ducky tries again by itself.";

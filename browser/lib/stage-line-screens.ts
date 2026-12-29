import { screenshotsOf } from "../../shared/screenshots.ts";
import { counted, joined, type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";
import { pullUrls } from "./work.ts";

export const screensOf = ({ overview, run, taskId, view }: Subject) =>
  taskId
    ? pullUrls(taskId, view, overview)
    : [run?.pull?.url].filter((url) => url !== undefined);

export function screensLine(subject: Subject): Said {
  const all = screensOf(subject).flatMap(
    (url) => screenshotsOf(url, subject.overview) ?? [],
  );
  if (!all.length) return;
  const count = all
    .flatMap((s) => s.pairs)
    .flatMap((p) => [p.before, p.after].filter(Boolean)).length;
  return {
    result: joined([
      count ? counted(count, "image") : "No image",
      all.some((s) => s.outdated) && "From an earlier commit",
    ]),
  };
}

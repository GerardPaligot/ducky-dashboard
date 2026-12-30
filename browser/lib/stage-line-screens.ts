import { imagesKey, screenshotsOf } from "../../shared/screenshots.ts";
import { counted, joined, type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";
import { pullUrls } from "./work.ts";

// Where the images are: with the pull requests, or with the workflow while it has none.
export const screensOf = ({ overview, run, taskId, view }: Subject) => [
  ...(taskId ? pullUrls(taskId, view, overview) : []),
  ...(run && !(taskId && run.pull) ? [imagesKey(run)] : []),
];

export function screensLine(subject: Subject): Said {
  const all = screensOf(subject).flatMap(
    (url) => screenshotsOf(url, subject.overview) ?? [],
  );
  if (!all.length) return;
  const count = all
    .flatMap((s) => s.pairs)
    .flatMap((p) => [p.before, p.after].filter(Boolean)).length;
  const videos = all.filter((s) => s.video).length;
  return {
    result: joined([
      count ? counted(count, "image") : !videos && "No image",
      !!videos && counted(videos, "video"),
      all.some((s) => s.outdated) && "From an earlier commit",
    ]),
  };
}

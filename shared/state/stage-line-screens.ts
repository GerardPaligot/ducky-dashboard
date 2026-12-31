import { imagesKey, screenshotsOf } from "../../shared/screenshots.ts";
import { counted, joined, type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { taskPRs } from "../../shared/links.ts";
import { runOf } from "./work.ts";

// The open pull requests of a task, and the one of its workflow, which stays after its merge.
export const pullUrls = (taskId: string, view: Snapshot, overview: Snapshot) =>
  [...taskPRs(taskId, view), runOf(taskId, overview)?.pull]
    .flatMap((pull) => pull?.url ?? [])
    .filter(
      (url, i, all) =>
        all.findIndex((u) => u.toLowerCase() === url.toLowerCase()) === i,
    );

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

import {
  type ScreenshotPair,
  type Screenshots,
} from "../../../shared/schema/screenshots.ts";
import { type ShownRun } from "../../../shared/schema/workflows.ts";
import { runs } from "./checks.ts";
import { run as largest } from "./largest.ts";

const wide = { width: 1280, height: 800 };
const phone = { width: 390, height: 844 };

// The policy of the page refuses an image that is inside the code.
const images = {
  wideBefore: new URL(
    "../images/plants-wide-before.svg?no-inline",
    import.meta.url,
  ),
  wideAfter: new URL(
    "../images/plants-wide-after.svg?no-inline",
    import.meta.url,
  ),
  phoneBefore: new URL(
    "../images/plants-phone-before.svg?no-inline",
    import.meta.url,
  ),
  phoneAfter: new URL(
    "../images/plants-phone-after.svg?no-inline",
    import.meta.url,
  ),
};

const onWide = (title: string): ScreenshotPair => ({
  ...{ title, size: "wide" },
  before: { src: images.wideBefore.href, ...wide },
  after: { src: images.wideAfter.href, ...wide },
});

const onPhone = (title: string): ScreenshotPair => ({
  ...{ title, size: "phone" },
  before: { src: images.phoneBefore.href, ...phone },
  after: { src: images.phoneAfter.href, ...phone },
});

const of = (
  { checks, pull }: ShownRun,
  pairs: ScreenshotPair[],
): Screenshots => {
  const { answer, head } = checks!.at(-1)!;
  return {
    ...{ url: pull!.url, commit: head, outdated: false, takenAt: answer!.at },
    pairs,
  };
};

export const screenshots: Screenshots[] = [
  of(
    runs.find((r) => r.title === "Sort the plants by room")!,
    [onWide("List of the plants"), onPhone("List of the plants")],
  ),
  of(largest, [
    ...["Plan of the year", "Plan of a month", "Empty month"].flatMap(
      (title) => [onWide(title), onPhone(title)],
    ),
    onPhone("Print the plan"),
  ]),
];

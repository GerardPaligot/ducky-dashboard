import { type Screenshots } from "../../../shared/schema/screenshots.ts";
import { runs } from "./checks.ts";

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

const { checks, pull } = runs.find(
  (r) => r.title === "Sort the plants by room",
)!;
const { answer, head } = checks!.at(-1)!;

export const screenshots: Screenshots[] = [
  {
    ...{ url: pull!.url, commit: head, outdated: false, takenAt: answer!.at },
    pairs: [
      {
        ...{ title: "List of the plants", size: "wide" },
        before: { src: images.wideBefore.href, ...wide },
        after: { src: images.wideAfter.href, ...wide },
      },
      {
        ...{ title: "List of the plants", size: "phone" },
        before: { src: images.phoneBefore.href, ...phone },
        after: { src: images.phoneAfter.href, ...phone },
      },
    ],
  },
];

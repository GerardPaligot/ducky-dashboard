import { Dialog } from "@base-ui/react/dialog";
import { ChevronLeft, ChevronRight, Images, X } from "lucide-react";
import { useRef, useState } from "react";
import { repositoryOf } from "../../shared/links.ts";
import {
  type Screenshots as Group,
  type ScreenshotPair,
} from "../../shared/schema/screenshots.ts";
import { screenshotsOf } from "../../shared/screenshots.ts";
import { useDucky } from "../lib/ducky.ts";
import { pullLabel } from "../lib/work.ts";

const heading = "What changed on screen";

const sizes = {
  wide: { label: "Wide screen", width: 1280, height: 800 },
  phone: { label: "Phone", width: 390, height: 844 },
};

const sides = ["before", "after"] as const;
type Side = (typeof sides)[number];
const sideNames: Record<Side, string> = { before: "Before", after: "After" };

// An image, or why there is none.
function Picture({
  pair,
  side,
  full,
}: {
  pair: ScreenshotPair;
  side: Side;
  full?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const image = pair[side];
  if (image && !failed)
    return (
      <img
        src={image.src}
        width={image.width}
        height={image.height}
        alt={`${sideNames[side]}: ${pair.title}, ${sizes[pair.size].label}`}
        loading={full ? "eager" : "lazy"}
        onError={() => setFailed(true)}
      />
    );
  const { width, height } =
    image ?? pair.before ?? pair.after ?? sizes[pair.size];
  return (
    <span
      className="no-image"
      style={full ? undefined : { aspectRatio: width / height }}
    >
      {image
        ? "This image did not load."
        : [`No image ${side} the change.`, pair.missing].join(" ")}
    </span>
  );
}

const Outdated = () => (
  <p className="waiting">
    These images are from an earlier version of this pull request.
  </p>
);

type Place = { index: number; side: Side };

// An image in full size and the way to the others, on top of the panel, which stays as it
// is.
function Viewer({
  group: { commit, outdated, pairs },
  place: { index, side },
  move,
}: {
  group: Group;
  place: Place;
  move: (place?: Place) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const pair = pairs[index];
  const image = pair[side];
  const step = (by: number) =>
    move({ side, index: (index + by + pairs.length) % pairs.length });
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) move();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="backdrop" forceRender />
        <Dialog.Popup
          className="popup screenshot-viewer"
          initialFocus={area}
          onKeyDown={(event) => {
            const { altKey, ctrlKey, key, metaKey, shiftKey } = event;
            if (altKey || ctrlKey || metaKey || shiftKey) return;
            if (key !== "ArrowLeft" && key !== "ArrowRight") return;
            // It would also scroll the image.
            event.preventDefault();
            move({ index, side: key === "ArrowLeft" ? "before" : "after" });
          }}
        >
          <Dialog.Close className="close" aria-label="Close">
            <X />
          </Dialog.Close>
          <div aria-live="polite" aria-atomic="true">
            <Dialog.Title>{pair.title}</Dialog.Title>
            <Dialog.Description className="muted">
              <b>{sideNames[side]}</b> · {sizes[pair.size].label}
              {image && ` · ${image.width} × ${image.height}`} · Commit{" "}
              <code>{commit.slice(0, 7)}</code>
            </Dialog.Description>
            {outdated && <Outdated />}
          </div>
          {/* Another side keeps the place in the image, and another pair starts at its top. */}
          <div
            className="screenshot-full"
            key={index}
            ref={area}
            role="group"
            aria-label="Image in full size"
            tabIndex={0}
          >
            <Picture key={image?.src ?? side} pair={pair} side={side} full />
          </div>
          <div className="screenshot-bar">
            {sides.map((s) => (
              <button
                className="secondary"
                key={s}
                aria-pressed={s === side}
                onClick={() => move({ index, side: s })}
              >
                {sideNames[s]}
              </button>
            ))}
            {pairs.length > 1 && (
              <>
                <button
                  className="secondary ml-auto"
                  aria-label="Previous pair"
                  onClick={() => step(-1)}
                >
                  <ChevronLeft />
                </button>
                <span>
                  {index + 1} of {pairs.length}
                </span>
                <button
                  className="secondary"
                  aria-label="Next pair"
                  onClick={() => step(1)}
                >
                  <ChevronRight />
                </button>
              </>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// The pairs of a pull request, or only the one at `first`.
function Pairs({ group, first }: { group: Group; first?: number }) {
  const [asked, setPlace] = useState<Place>();
  const { commit, note, outdated, pairs } = group;
  // A new test can bring fewer pairs.
  const place = asked && pairs[asked.index] ? asked : undefined;
  const shown = pairs
    .map((pair, index) => ({ pair, index }))
    .filter(({ index }) => first === undefined || first === index);
  return (
    <>
      {outdated && pairs.length > 0 && <Outdated />}
      {shown.map(({ pair, index }) => (
        <div className="screenshot-pair" key={index}>
          <p>
            <b>{pair.title}</b> · {sizes[pair.size].label}
            {first !== undefined && (
              <>
                {" "}
                · Commit <code>{commit.slice(0, 7)}</code>
              </>
            )}
          </p>
          <div className={pair.size}>
            {sides.map((side) => {
              const picture = (
                <Picture key={pair[side]?.src} pair={pair} side={side} />
              );
              return (
                <figure key={side}>
                  <figcaption>{sideNames[side]}</figcaption>
                  {pair[side] ? (
                    <button
                      title="Open in full size"
                      onClick={() => setPlace({ index, side })}
                    >
                      {picture}
                    </button>
                  ) : (
                    picture
                  )}
                </figure>
              );
            })}
          </div>
        </div>
      ))}
      {first !== undefined && pairs.length > 1 && (
        <button
          className="secondary"
          onClick={() => setPlace({ index: first, side: "before" })}
        >
          <Images />
          See all {pairs.length} pairs
        </button>
      )}
      {first === undefined && note && <p className="muted">{note}</p>}
      {place && <Viewer group={group} place={place} move={setPlace} />}
    </>
  );
}

// What each of these pull requests changes on screen.
export function Screenshots({ urls }: { urls: string[] }) {
  // Only the overview has them.
  const { data } = useDucky();
  const groups = urls.flatMap((url) => screenshotsOf(url, data) ?? []);
  if (!groups.length) return null;
  return (
    <section className="screenshots" aria-label={heading}>
      <h3>{heading}</h3>
      {groups.map((group) => (
        <div key={group.url}>
          <p className="muted">
            {groups.length > 1 &&
              pullLabel(
                Number(group.url.split("/").pop()),
                repositoryOf(group.url),
                data,
              ) + " · "}
            Commit <code>{group.commit.slice(0, 7)}</code>
          </p>
          <Pairs group={group} />
        </div>
      ))}
    </section>
  );
}

// The first pair with an image, where the owner is about to merge. `head` is the commit
// that this merges, which the lists can have later.
export function FirstScreenshots({
  url,
  head,
}: {
  url: string;
  head?: string;
}) {
  const { data } = useDucky();
  const group = screenshotsOf(url, data);
  const first = group?.pairs.findIndex((p) => p.before || p.after) ?? -1;
  if (!group || first < 0) return null;
  const outdated = head ? head !== group.commit : group.outdated;
  return (
    <div className="screenshots first" role="group" aria-label={heading}>
      <Pairs group={{ ...group, outdated }} first={first} />
    </div>
  );
}

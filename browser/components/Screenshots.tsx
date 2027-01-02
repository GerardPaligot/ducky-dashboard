import { Dialog } from "@base-ui/react/dialog";
import { ChevronLeft, ChevronRight, Images, X } from "lucide-react";
import { useRef, useState } from "react";
import { repositoryOf } from "../../shared/links.ts";
import {
  type Screenshots as Group,
  type ScreenshotPair,
  type Video,
} from "../../shared/schema/screenshots.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { imagesKey, screenshotsOf, titleOf } from "../../shared/screenshots.ts";
import { sourceOf } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { pullLabel } from "../../shared/state/work.ts";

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
        src={sourceOf(image.src)}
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

const isPull = (url: string) => !url.startsWith("run:");

const Outdated = ({ url }: { url: string }) => (
  <p className="waiting">
    These images are from an earlier version of this{" "}
    {isPull(url) ? "pull request" : "work"}.
  </p>
);

type Place = { index: number; side: Side };

// An image in full size and the way to the others, on top of the panel, which stays as it
// is.
function Viewer({
  group: { commit, outdated, pairs, url },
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
              <code>{(pair.commit ?? commit).slice(0, 7)}</code>
            </Dialog.Description>
            {outdated && <Outdated url={url} />}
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

// A video of the product, which never starts by itself. `of` is the commit that its group
// already names.
function Film({ video, of }: { video: Video; of?: string }) {
  const [failed, setFailed] = useState(false);
  const { commit, seconds, src, title } = video;
  return (
    <div className="screenshot-video">
      <p>
        <b>{title}</b> · Video of {Math.max(1, Math.round(seconds))} s
        {commit !== of && (
          <>
            {" "}
            · Commit <code>{commit.slice(0, 7)}</code>
          </>
        )}
      </p>
      {failed ? (
        <span className="no-image">This video did not load.</span>
      ) : (
        <video
          key={src}
          src={sourceOf(src)}
          controls
          playsInline
          preload="metadata"
          aria-label={`Video: ${title}`}
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

// The pairs of a pull request, or only those at `some`.
function Pairs({ group, some }: { group: Group; some?: number[] }) {
  const [asked, setPlace] = useState<Place>();
  const { commit, note, outdated, pairs, url } = group;
  // A new test can bring fewer pairs.
  const place = asked && pairs[asked.index] ? asked : undefined;
  const shown = pairs
    .map((pair, index) => ({ pair, index }))
    .filter(({ index }) => !some || some.includes(index));
  return (
    <>
      {outdated && pairs.length > 0 && <Outdated url={url} />}
      {shown.map(({ pair, index }) => (
        <div className="screenshot-pair" key={index}>
          <p>
            <b>{pair.title}</b> · {sizes[pair.size].label}
            {(some || (pair.commit ?? commit) !== commit) && (
              <>
                {" "}
                · Commit <code>{(pair.commit ?? commit).slice(0, 7)}</code>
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
      {some && pairs.length > some.length && (
        <button
          className="secondary"
          onClick={() => setPlace({ index: some[0], side: "before" })}
        >
          <Images />
          See all {pairs.length} pairs
        </button>
      )}
      {!some && note && <p className="muted">{note}</p>}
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
              isPull(group.url) &&
              pullLabel(
                Number(group.url.split("/").pop()),
                repositoryOf(group.url),
                data,
              ) + " · "}
            Commit <code>{group.commit.slice(0, 7)}</code>
          </p>
          <Pairs group={group} />
          {group.video && <Film video={group.video} of={group.commit} />}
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
  const { commit = group.commit } = group.pairs[first];
  const outdated = head ? head !== commit : group.outdated;
  return (
    <div className="screenshots first" role="group" aria-label={heading}>
      <Pairs group={{ ...group, outdated }} some={[first]} />
    </div>
  );
}

// What the proof of one criterion shows: the images of its report with these titles, and its
// video. A newer test can have replaced them.
export function ProofImages({
  from,
  run,
  titles,
  video,
}: {
  run: ShownRun;
  // The report.
  from: string;
  titles: string[];
  video: boolean;
}) {
  const { data } = useDucky();
  const group = screenshotsOf(imagesKey(run), data);
  const names = [...new Set(titles.map(titleOf))];
  const pairs = group?.pairs ?? [];
  const some = pairs.flatMap((p, i) =>
    p.from === from && names.includes(p.title) ? [i] : [],
  );
  const gone = names.filter(
    (name) => !some.some((i) => pairs[i].title === name),
  );
  const film = group?.video?.from === from ? group.video : undefined;
  const refused = group?.noVideo?.from === from ? group.noVideo.why : undefined;
  return (
    <div className="screenshots" role="group" aria-label="Images of this proof">
      {group && some.length > 0 && (
        <Pairs group={{ ...group, outdated: false }} some={some} />
      )}
      {gone.map((name) => (
        <p key={name}>
          <b>{name}</b> · Ducky does not have this image any more.
        </p>
      ))}
      {video &&
        (film ? (
          <Film video={film} />
        ) : (
          <p>{refused ?? "Ducky does not have this video any more."}</p>
        ))}
    </div>
  );
}

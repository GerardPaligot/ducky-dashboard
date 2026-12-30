import { type Video } from "../shared/schema/screenshots.ts";
import { videoSeconds } from "../shared/screenshots.ts";

// What a video is, from its content. A name or a type that somebody gives says nothing.

export type VideoFacts = Pick<Video, "type" | "seconds">;

const notWhole = "is not a whole MP4 or WebM video";
const noLength = "does not say its length";

// A recorder can stop some frames late.
const longest = videoSeconds + 0.5;

type Part = { name: string; from: number; to: number };

// The boxes between two places. Undefined when one does not end where it says.
function boxes(bytes: Buffer, from: number, to: number): Part[] | undefined {
  const found: Part[] = [];
  let at = from;
  while (at < to) {
    if (at + 8 > to) return;
    const short = bytes.readUInt32BE(at);
    const isLong = short === 1;
    if (isLong && at + 16 > to) return;
    const size = isLong ? Number(bytes.readBigUInt64BE(at + 8)) : short;
    const head = isLong ? 16 : 8;
    if (size < head || at + size > to) return;
    const name = bytes.toString("latin1", at + 4, at + 8);
    found.push({ name, from: at + head, to: at + size });
    at += size;
  }
  return found;
}

const inside = (bytes: Buffer, parts: Part[], name: string) =>
  parts
    .filter((p) => p.name === name)
    .flatMap(({ from, to }) => boxes(bytes, from, to) ?? []);

// The length in seconds, or 0 without one.
function movieLength(bytes: Buffer, header?: Part) {
  if (!header || header.from >= header.to) return 0;
  const isLong = bytes[header.from] === 1;
  // After the version, the flags and two dates.
  const at = header.from + (isLong ? 20 : 12);
  if (at + (isLong ? 12 : 8) > header.to) return 0;
  const scale = bytes.readUInt32BE(at);
  const length = isLong
    ? Number(bytes.readBigUInt64BE(at + 4))
    : bytes.readUInt32BE(at + 4);
  return scale ? length / scale : 0;
}

function readMp4(bytes: Buffer): number | undefined {
  const top = boxes(bytes, 0, bytes.length);
  if (top?.[0]?.name !== "ftyp" || !top.some((p) => p.name === "mdat")) return;
  const movie = inside(bytes, top, "moov");
  const media = inside(bytes, inside(bytes, movie, "trak"), "mdia");
  const hasPicture = media.some(
    ({ from, name, to }) =>
      name === "hdlr" &&
      from + 12 <= to &&
      bytes.toString("latin1", from + 8, from + 12) === "vide",
  );
  if (!hasPicture) return;
  return movieLength(
    bytes,
    movie.find((p) => p.name === "mvhd"),
  );
}

// The IDs of Matroska, with the bits that say their length.
const ids = {
  head: 0x1a45dfa3,
  kind: 0x4282,
  segment: 0x18538067,
  info: 0x1549a966,
  length: 0x4489,
  scale: 0x2ad7b1,
  tracks: 0x1654ae6b,
  track: 0xae,
  trackKind: 0x83,
};

type Element = { id: number; from: number; to: number };

// A number whose first bits say how many bytes it has. `keep` leaves them in it.
function numberAt(bytes: Buffer, at: number, to: number, keep: boolean) {
  const first = bytes[at];
  if (at >= to || !first) return;
  const size = Math.clz32(first) - 23;
  if (at + size > to) return;
  let value = keep ? first : first & (0xff >> size);
  let isUnknown = (first | (0xff << (8 - size))) % 256 === 0xff;
  for (let i = 1; i < size; i++) {
    value = value * 256 + bytes[at + i];
    isUnknown &&= bytes[at + i] === 0xff;
  }
  return { value, size, isUnknown };
}

// The elements between two places. Undefined when one has no size, or does not end there.
function elements(
  bytes: Buffer,
  from: number,
  to: number,
): Element[] | undefined {
  const found: Element[] = [];
  let at = from;
  while (at < to) {
    const id = numberAt(bytes, at, to, true);
    if (!id || id.size > 4) return;
    const size = numberAt(bytes, at + id.size, to, false);
    if (!size || size.isUnknown) return;
    const start = at + id.size + size.size;
    if (start + size.value > to) return;
    at = start + size.value;
    found.push({ id: id.value, from: start, to: at });
  }
  return found;
}

const within = (bytes: Buffer, all: Element[], id: number) =>
  all
    .filter((e) => e.id === id)
    .flatMap(({ from, to }) => elements(bytes, from, to) ?? []);

function wholeNumber(bytes: Buffer, element?: Element) {
  if (!element) return;
  const { from, to } = element;
  return to > from && to - from <= 6
    ? bytes.readUIntBE(from, to - from)
    : undefined;
}

function floatIn(bytes: Buffer, element?: Element) {
  const size = element && element.to - element.from;
  if (size === 4) return bytes.readFloatBE(element!.from);
  return size === 8 ? bytes.readDoubleBE(element!.from) : 0;
}

function readWebm(bytes: Buffer): number | undefined {
  const top = elements(bytes, 0, bytes.length);
  if (top?.length !== 2 || top[0].id !== ids.head || top[1].id !== ids.segment)
    return;
  const kind = within(bytes, top, ids.head).find((e) => e.id === ids.kind);
  if (
    !kind ||
    bytes.toString("latin1", kind.from, kind.to).replace(/\0+$/u, "") !== "webm"
  )
    return;
  const segment = within(bytes, top, ids.segment);
  const tracks = within(bytes, within(bytes, segment, ids.tracks), ids.track);
  const hasPicture = tracks.some(
    (e) => e.id === ids.trackKind && wholeNumber(bytes, e) === 1,
  );
  if (!hasPicture) return;
  const info = within(bytes, segment, ids.info);
  const scale =
    wholeNumber(
      bytes,
      info.find((e) => e.id === ids.scale),
    ) ?? 1_000_000;
  const length = floatIn(
    bytes,
    info.find((e) => e.id === ids.length),
  );
  return (length * scale) / 1e9;
}

// The type and the length of a whole video, or why Ducky does not take the file.
export function videoIn(bytes: Buffer): VideoFacts | string {
  const isWebm = bytes.length > 4 && bytes.readUInt32BE(0) === ids.head;
  const seconds = isWebm ? readWebm(bytes) : readMp4(bytes);
  if (seconds === undefined) return notWhole;
  if (!(seconds > 0) || !Number.isFinite(seconds)) return noLength;
  if (seconds > longest) return `is longer than ${videoSeconds} seconds`;
  return { type: isWebm ? "video/webm" : "video/mp4", seconds };
}

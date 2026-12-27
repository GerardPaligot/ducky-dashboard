import { crc32 } from "node:zlib";

// What an image is, from its content. A name or a type that somebody gives says nothing.

export type Image = {
  type: "image/png" | "image/jpeg";
  width: number;
  height: number;
};

// A small file can unpack to more than a phone can show.
const longestSide = 20_000;
const mostPixels = 60_000_000;

const pngStart = Buffer.from("\x89PNG\r\n\x1a\n", "latin1");

type Size = Pick<Image, "width" | "height">;

// Reads every part up to the end, so a file with something else in it is refused.
function readPng(bytes: Buffer): Size | undefined {
  let size: Size | undefined;
  let hasPixels = false;
  for (let at = pngStart.length; at + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(at);
    const name = bytes.toString("latin1", at + 4, at + 8);
    const end = at + 12 + length;
    if (end > bytes.length || !size !== (name === "IHDR")) return;
    const sum = crc32(bytes.subarray(at + 4, end - 4));
    if (sum !== bytes.readUInt32BE(end - 4)) return;
    if (name === "IHDR") {
      if (length !== 13) return;
      size = {
        width: bytes.readUInt32BE(at + 8),
        height: bytes.readUInt32BE(at + 12),
      };
    }
    hasPixels ||= name === "IDAT" && length > 0;
    if (name === "IEND")
      return hasPixels && end === bytes.length ? size : undefined;
    at = end;
  }
}

// Where the next part begins. The pixels have no length, and marks of their own.
function afterPixels(bytes: Buffer, from: number) {
  for (let at = from; ; at += 2) {
    at = bytes.indexOf(0xff, at);
    if (at < 0 || at + 1 >= bytes.length) return bytes.length;
    const mark = bytes[at + 1];
    // One more byte of this value is only filling.
    if (mark === 0xff) at--;
    else if (mark !== 0 && !(mark >= 0xd0 && mark <= 0xd7)) return at;
  }
}

// The other parts have a length. An image can have several parts with pixels.
function readJpeg(bytes: Buffer): Size | undefined {
  let size: Size | undefined;
  let hasPixels = false;
  for (let at = 2; at + 2 <= bytes.length;) {
    if (bytes[at] !== 0xff) return;
    const mark = bytes[at + 1];
    if (mark === 0xff) {
      at++;
      continue;
    }
    if (mark === 0xd9)
      return hasPixels && at + 2 === bytes.length ? size : undefined;
    if (at + 4 > bytes.length) return;
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2 || at + 2 + length > bytes.length) return;
    // These share their range with the marks of a frame.
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) {
      if (length < 8) return;
      size = {
        width: bytes.readUInt16BE(at + 7),
        height: bytes.readUInt16BE(at + 5),
      };
    }
    at += 2 + length;
    if (mark === 0xda) {
      hasPixels = true;
      at = afterPixels(bytes, at);
    }
  }
}

// Undefined for anything that is not a whole PNG or JPEG of a usual size.
export function imageIn(bytes: Buffer): Image | undefined {
  const png = bytes.subarray(0, pngStart.length).equals(pngStart);
  const jpeg = bytes.length > 4 && bytes.readUInt16BE(0) === 0xffd8;
  const size = png ? readPng(bytes) : jpeg ? readJpeg(bytes) : undefined;
  if (!size) return;
  const { width, height } = size;
  if (!width || !height || Math.max(width, height) > longestSide) return;
  if (width * height > mostPixels) return;
  return { type: png ? "image/png" : "image/jpeg", width, height };
}

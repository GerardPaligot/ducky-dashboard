import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { screenshotFolder } from "../shared/screenshots.ts";
import { crc32, deflateSync } from "node:zlib";

function part(name: string, content: Buffer) {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(content.length);
  const body = Buffer.concat([Buffer.from(name, "latin1"), content]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, sum]);
}

// A grey image that a browser can show. `extra` makes the file as large as a test needs.
export function png(width = 4, height = 3, extra = 0) {
  const size = Buffer.alloc(13);
  size.writeUInt32BE(width, 0);
  size.writeUInt32BE(height, 4);
  size.set([8, 0, 0, 0, 0], 8);
  // Each row has one byte more, for its filter.
  const rows = Buffer.alloc((width + 1) * height, 128);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0;
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    part("IHDR", size),
    ...(extra ? [part("tEXt", Buffer.alloc(extra, 65))] : []),
    part("IDAT", deflateSync(rows)),
    part("IEND", Buffer.alloc(0)),
  ]);
}

// The parts of a JPEG that say what it is. Its pixels are not real.
export const jpeg = (width = 4, height = 3) =>
  Buffer.from([
    ...[0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1],
    ...[0xff, 0xc4, 0, 3, 0],
    ...[0xff, 0xc0, 0, 11, 8, height >> 8, height & 255],
    ...[width >> 8, width & 255, 1, 1, 0x11, 0],
    ...[0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9],
  ]);

export type Files = Record<string, Buffer | string>;

// The files that the agent of a test leaves in its worktree, at the time of the test.
export function leave(worktree: string, files: Files) {
  const place = join(worktree, screenshotFolder);
  mkdirSync(place, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(place, name), content);
    utimesSync(join(place, name), new Date(), new Date());
  }
  return place;
}

import "../testing/setup.ts";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import assert from "node:assert/strict";
import { jpeg, png } from "./images.fixture.ts";
import { imageIn } from "./images.ts";

test("A PNG and a JPEG give their type and their size", () => {
  assert.deepEqual(imageIn(png(640, 480)), {
    ...{ type: "image/png", width: 640, height: 480 },
  });
  assert.deepEqual(imageIn(jpeg(1200, 700)), {
    ...{ type: "image/jpeg", width: 1200, height: 700 },
  });
});

test("Only a whole PNG or JPEG is an image", () => {
  const real = png();
  const photo = jpeg();
  for (const [name, bytes] of Object.entries({
    empty: Buffer.alloc(0),
    "one byte": Buffer.from([0xff]),
    page: Buffer.from("<!doctype html><script>alert(1)</script>"),
    drawing: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    "GIF file": Buffer.from("GIF89a\x01\0\x01\0\0\0\0;", "latin1"),
    "start of a PNG, then a page": Buffer.concat([
      real.subarray(0, 8),
      Buffer.from("<script>alert(1)</script>".repeat(4)),
    ]),
    "PNG that was cut": real.subarray(0, -6),
    "PNG with something after it": Buffer.concat([real, Buffer.from("more")]),
    "PNG without pixels": Buffer.concat([
      real.subarray(0, 33),
      real.subarray(-12),
    ]),
    "PNG whose pixels changed": Buffer.concat([
      real.subarray(0, 41),
      Buffer.alloc(4),
      real.subarray(45),
    ]),
    "JPEG with something hidden after its end": Buffer.concat([
      photo,
      Buffer.from("<script>"),
      photo.subarray(-2),
    ]),
    "JPEG that was cut": photo.subarray(0, -2),
    "JPEG with something after it": Buffer.concat([photo, Buffer.from("<a>")]),
    "JPEG without a size": Buffer.from([
      0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9,
    ]),
  }))
    assert.equal(imageIn(bytes), undefined, name);
});

test("A JPEG can have several scans, and marks inside its pixels", () => {
  const photo = jpeg(40, 30);
  const scan = photo.subarray(photo.indexOf(Buffer.from([0xff, 0xda])), -2);
  const marks = Buffer.from([0xff, 0, 0xff, 0xd0, 7, 0xff, 0xff]);
  const more = Buffer.concat([
    photo.subarray(0, -2),
    marks.subarray(0, 5),
    scan,
    marks.subarray(5, 6),
    photo.subarray(-2),
  ]);
  assert.equal(imageIn(more)?.width, 40);
});

test("An image that no screen can have is refused", () => {
  const claims = (width: number, height: number) => {
    const bytes = png();
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    bytes.writeUInt32BE(crc32(bytes.subarray(12, 29)), 29);
    return imageIn(bytes);
  };
  assert.ok(claims(3000, 19_000));
  assert.equal(claims(0, 10), undefined);
  assert.equal(claims(100, 20_001), undefined);
  assert.equal(claims(19_000, 19_000), undefined);
});

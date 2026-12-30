import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { png } from "./images.fixture.ts";
import { videoIn } from "./videos.ts";
import { mp4, webm } from "./videos.fixture.ts";

test("A video says its type and its length", () => {
  const isMp4 = { type: "video/mp4", seconds: 2 };
  assert.deepEqual(videoIn(mp4()), isMp4);
  assert.deepEqual(videoIn(mp4(2, { version: 1 })), isMp4);
  assert.deepEqual(videoIn(mp4(2, { long: true })), isMp4);
  const isWebm = { type: "video/webm", seconds: 2 };
  assert.deepEqual(videoIn(webm()), isWebm);
  assert.deepEqual(videoIn(webm(2, { scale: 500_000 })), isWebm);
  // A recorder can stop some frames late.
  assert.equal(typeof videoIn(mp4(30.4)), "object");
});

test("Ducky says why it does not take a video", () => {
  const long = /^is longer than 30 seconds$/;
  const none = /^does not say its length$/;
  const broken = /^is not a whole MP4 or WebM video$/;
  const after = Buffer.from("more");
  const named = (from: string, to: string) => {
    const bytes = mp4();
    bytes.write(to, bytes.indexOf(from), "latin1");
    return bytes;
  };
  const segment = webm().subarray(webm().indexOf("1853806701", "hex"));
  const cases: [string, Buffer, RegExp][] = [
    ["a long MP4", mp4(31), long],
    ["a long WebM", webm(31), long],
    ["an MP4 without a length", mp4(0), none],
    ["a WebM without a length", webm(-1), none],
    ["a WebM whose length is no number", webm(Infinity), none],
    ["a cut MP4", mp4().subarray(0, -3), broken],
    ["a cut WebM", webm().subarray(0, -3), broken],
    ["an MP4 with something after it", Buffer.concat([mp4(), after]), broken],
    ["a WebM with something after it", Buffer.concat([webm(), after]), broken],
    ["an MP4 with only sound", mp4(2, { kind: "soun" }), broken],
    ["a WebM with only sound", webm(2, { track: 2 }), broken],
    ["another kind of Matroska", webm(2, { doc: "matroska" }), broken],
    // As one that a recorder writes to a pipe.
    ["a WebM of unknown size", webm(2, { unknown: true }), broken],
    // Its size has one byte, which could also be the number 127.
    [
      "a short WebM of unknown size",
      webm(2, { unknown: true, pixels: 54 }),
      broken,
    ],
    ["a WebM with two parts", Buffer.concat([webm(), segment]), broken],
    ["an MP4 that does not say its kind", named("ftyp", "free"), broken],
    ["an MP4 without pictures", named("mdat", "free"), broken],
    ["an image", png(2, 2), broken],
    ["nothing", Buffer.alloc(0), broken],
    ["a few bytes", Buffer.from([0x1a, 0x45]), broken],
  ];
  for (const [name, bytes, why] of cases) {
    const found = videoIn(bytes);
    assert.match(typeof found === "string" ? found : "a video", why, name);
  }
});

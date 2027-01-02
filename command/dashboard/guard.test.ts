import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { type IncomingMessage } from "node:http";
import { test } from "node:test";
import { askerOf, fromElsewhere, mayChange } from "./guard.ts";

const mac = "http://127.0.0.1:4179";
const phone = "https://ducky.example.com";
const asked = (headers: Record<string, string | undefined>) =>
  ({ headers }) as unknown as IncomingMessage;

test("Another site, and another name for this computer, get nothing", () => {
  for (const origin of [mac, phone]) {
    const { host } = new URL(origin);
    for (const [headers, passes] of [
      [{ host }, true],
      [{ host, origin }, true],
      [{ host, origin, "sec-fetch-site": "same-origin" }, true],
      // A link of another site opens the page.
      [
        {
          ...{ host, "sec-fetch-site": "cross-site" },
          "sec-fetch-mode": "navigate",
        },
        true,
      ],
      [
        {
          ...{ host, "sec-fetch-site": "cross-site" },
          "sec-fetch-mode": "cors",
        },
        false,
      ],
      [{ host, "sec-fetch-site": "cross-site" }, false],
      [{ host: "evil.example" }, false],
      [{}, false],
      [{ host, origin: "https://evil.example" }, false],
      [{ host, origin: "null" }, false],
    ] as const)
      assert.equal(
        fromElsewhere(asked(headers), origin)?.status,
        passes ? undefined : 403,
        JSON.stringify(headers),
      );
  }
});

test("A change needs the origin and the token of the page", () => {
  const say = (
    headers: Record<string, string>,
    more: Partial<Parameters<typeof mayChange>[1]> = {},
  ) =>
    mayChange(asked(headers), {
      ...{ from: "mac", isPairing: false, origin: mac, token: "right" },
      ...more,
    })?.status;
  assert.equal(say({ origin: mac, "x-ducky-token": "right" }), undefined);
  for (const headers of [
    { origin: mac },
    { origin: mac, "x-ducky-token": "wrong" },
    { origin: mac, "x-ducky-token": "" },
    { "x-ducky-token": "right" },
    { origin: phone, "x-ducky-token": "right" },
  ] as Record<string, string>[]) {
    assert.equal(say(headers), 403, JSON.stringify(headers));
    assert.equal(say(headers, { from: "device" }), 403);
  }
  // A device that pairs has no token yet, but it has the origin.
  const pairing = { from: "newcomer", isPairing: true, origin: phone } as const;
  assert.equal(say({ origin: phone }, pairing), undefined);
  assert.equal(say({}, pairing), 403);
  // The service tells it to pair first.
  assert.equal(say({}, { from: "newcomer" }), undefined);
});

test("The listener says who asks, and the cookie only which device", () => {
  const cookie = "a=1; __Host-ducky=token; b=2";
  const [here, away] = [false, true].map((isRemote) => ({
    ...{ isRemote, origin: phone },
  }));
  assert.deepEqual(askerOf(asked({ cookie }), here), { from: "mac" });
  assert.deepEqual(askerOf(asked({ cookie }), away), {
    ...{ from: "device", device: "token" },
  });
  for (const other of [undefined, "ducky=token", "__Host-ducky=a b"])
    assert.deepEqual(askerOf(asked({ cookie: other }), away), {
      from: "newcomer",
    });
});

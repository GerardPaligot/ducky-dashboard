import "../testing/setup.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { left, pretendLinux, skip } from "./linux.fixture.ts";
import { goesBackWithBoth, updatesFromOlder } from "./two-services.fixture.ts";

describe("the two services on Linux", { concurrency: 2, skip }, () => {
  test("An older version updates to one with a dashboard, and comes back", async (t) => {
    const f = await updatesFromOlder(t, pretendLinux);
    // The unit of the server, and its start with the computer.
    assert.equal(left(f).length, 2);
  });

  test("A version whose page does not start goes back with both services", (t) =>
    goesBackWithBoth(t, pretendLinux));
});

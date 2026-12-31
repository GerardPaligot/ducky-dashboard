import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ownerOf } from "./account-owner.ts";

test("The same email and organization are one owner, however the email is written", () => {
  const owner = ownerOf("me@example.com", "one");
  assert.ok(owner && !owner.includes("me@"));
  assert.equal(ownerOf(" Me@Example.com ", "one"), owner);
  assert.notEqual(ownerOf("me@example.com", "two"), owner);
  assert.notEqual(ownerOf("me@example.com"), owner);
  assert.equal(ownerOf("me@example.com", null), ownerOf("me@example.com"));
});

test("Without an email, nobody knows the owner", () => {
  for (const email of [undefined, null, "", " "])
    assert.equal(ownerOf(email, "one"), undefined);
});

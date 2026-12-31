import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ownerOf } from "./account-owner.ts";

test("The same email and organization are one owner, however the email is written", () => {
  const owner = ownerOf("claude", "me@example.com", "one");
  assert.ok(owner && !owner.includes("me@"));
  assert.equal(ownerOf("claude", " Me@Example.com ", "one"), owner);
  assert.notEqual(ownerOf("claude", "me@example.com", "two"), owner);
});

test("Without an email, nobody knows the owner", () => {
  for (const email of [undefined, null, "", " "])
    assert.equal(ownerOf("claude", email, "one"), undefined);
});

test("Without its organization, only a tool that has none says the owner", () => {
  for (const organization of [undefined, null, ""]) {
    for (const provider of ["claude", "codex"])
      assert.equal(
        ownerOf(provider, "me@example.com", organization),
        undefined,
      );
    assert.ok(ownerOf("antigravity", "me@example.com", organization));
  }
});

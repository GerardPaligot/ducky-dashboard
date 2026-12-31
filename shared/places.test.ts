import "../testing/setup.ts";
import assert from "node:assert/strict";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import {
  agentOn,
  computerId,
  computerOf,
  idOf,
  isFolder,
  pathOf,
  placeOn,
} from "./places.ts";

const there = "computer-1a2b3c4d";

test("a place and an agent give back what they were made of", () => {
  for (const path of [
    "/",
    "/work/a/b",
    "/a/..b/c..",
    "/a/...",
    "/a:b/c_d",
    "/$(x) 'y'",
  ]) {
    const place = placeOn(there, path);
    assert.equal(place, `${there}:${path}`);
    assert.equal(computerOf(place), there);
    assert.equal(pathOf(place), path);
    assert.ok(isFolder(place));
  }
  for (const id of ["a", "a_b", "3f0c-11"]) {
    const agent = agentOn(there, id);
    assert.equal(agent, `${there}_${id}`);
    assert.equal(computerOf(agent), there);
    assert.equal(idOf(agent), id);
  }
});

test("this Mac adds nothing", () => {
  assert.equal(placeOn(undefined, "/a"), "/a");
  assert.equal(agentOn(undefined, "a_b"), "a_b");
  for (const value of ["/a", "a_b", "/computer-1a2b3c4d:/a"]) {
    assert.equal(computerOf(value), undefined);
    assert.equal(pathOf(value), value);
    assert.equal(idOf(value), value);
  }
  assert.ok(isFolder("/a"));
  assert.ok(!isFolder("a"));
});

test("the host of a tool is not a computer", () => {
  const place = "ssh://computer.example.com:/work/a";
  assert.equal(computerOf(place), undefined);
  assert.equal(pathOf(place), place);
  assert.ok(!isFolder(place));
});

test("a wrong ID or path is refused", () => {
  for (const id of [
    "",
    "mac",
    "computer-1a2b3c4",
    "computer-1a2b3c4d5",
    "computer-1A2B3C4D",
    " computer-1a2b3c4d",
    "computer-1a2b3c4d\n",
  ]) {
    assert.ok(!computerId.safeParse(id).success, id);
    if (!id) continue;
    assert.throws(() => placeOn(id, "/a"));
    assert.throws(() => agentOn(id, "a"));
    assert.equal(computerOf(id + ":/a"), undefined);
  }
  for (const path of [
    "",
    "a",
    "~/a",
    "/a\nb",
    "/a\0",
    "/a\u007f",
    "/..",
    "/a/../b",
    "/a/./b",
  ])
    assert.throws(() => placeOn(there, path));
  assert.throws(() => agentOn(there, ""));
  assert.equal(computerOf(there + ":a"), undefined);
});

test("the functions for paths work on a place", () => {
  const place = placeOn(there, "/work/a");
  assert.equal(join(place, "b"), there + ":/work/a/b");
  assert.equal(join(place, "../c"), there + ":/work/c");
  assert.equal(dirname(place), there + ":/work");
  assert.equal(basename(place), "a");
});

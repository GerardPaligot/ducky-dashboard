import "../../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeOffer } from "../../../shared/schema/merges.ts";
import { notes, pullUrl } from "../data/basics.ts";
import { answer } from "../server.ts";
import { read } from "../state.ts";

const inNotes = (number: number) =>
  `https://github.com/${notes}/pull/${number}`;
const ask = async (path: string, value?: unknown) => {
  const response = await answer(
    path,
    value === undefined ? {} : { method: "POST", body: JSON.stringify(value) },
  );
  return { status: response.status, body: await response.json() };
};
const readOffer = (url: string) =>
  ask("/api/page/merge-offer?url=" + encodeURIComponent(url));
const offerOf = async (url: string) =>
  mergeOffer.parse((await readOffer(url)).body);
const listed = (url: string) => read().prs.some((p) => p.url === url);

test("a merge removes the pull request and completes its issue, once", async () => {
  const url = inNotes(17);
  const { head, base, methods, preferred, closes } = await offerOf(url);
  assert.deepEqual(methods, ["squash"]);
  assert.deepEqual(
    closes.map((c) => c.id),
    [notes + "#11"],
  );
  const request = { url, head, base, method: preferred };
  assert.equal((await ask("/api/page/merge", request)).status, 200);
  assert.equal(listed(url), false);
  const issue = read().tasks.find((t) => t.id === notes + "#11");
  assert.equal(issue?.completed, true);
  assert.equal((await ask("/api/page/merge", request)).status, 409);
});

test("a request that does not match the offer merges nothing", async () => {
  const url = pullUrl(8428);
  const { head, base } = await offerOf(url);
  const request = { url, head, base, method: "squash" };
  for (const wrong of [{ head: "f".repeat(40) }, { base: "main" }]) {
    const { status, body } = await ask("/api/page/merge", {
      ...request,
      ...wrong,
    });
    assert.equal(status, 409);
    assert.match(body.error, /changed/);
  }
  assert.equal(listed(url), true);
});

test("the next merge of a repository starts with the last method", async () => {
  const url = pullUrl(8428);
  const { head, base, preferred } = await offerOf(url);
  assert.equal(preferred, "merge");
  await ask("/api/page/merge", { url, head, base, method: "rebase" });
  assert.equal((await offerOf(pullUrl(8426))).preferred, "rebase");
});

test("one that is not ready is refused with its reason", async () => {
  for (const [url, reason] of [
    [pullUrl(8431), /CI failed/],
    [pullUrl(8424), /Merge #8423 first/],
    [inNotes(16), /no CI/],
  ] as const) {
    const pr = read().prs.find((p) => p.url === url)!;
    const request = {
      url,
      head: pr.headRefOid,
      base: pr.baseRefName,
      method: "squash",
    };
    for (const { status, body } of [
      await readOffer(url),
      await ask("/api/page/merge", request),
    ]) {
      assert.equal(status, 409);
      assert.match(body.error, reason);
    }
    assert.equal(listed(url), true);
  }
});

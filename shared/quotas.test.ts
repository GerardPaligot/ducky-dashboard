import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { overQuota, quotaNote, quotaOf } from "./quotas.ts";
import { type Quota, type QuotaWindow } from "./schema/quotas.ts";

const now = Date.parse("2026-05-01T12:00:00.000Z");
const day = 86_400_000;
const at = (time: number) => new Date(time).toISOString();

const quota = (...windows: QuotaWindow[]): Quota => ({
  ...{ orchestrator: "orca", provider: "claude", account: "one" },
  ...{ at: at(now), windows },
});
const session = (used: number, resetsAt = at(now + 60_000)): QuotaWindow => ({
  ...{ kind: "session", used, resetsAt },
});

test("An account is over from the limit on, until its reset", () => {
  for (const [used, limit, isOver] of [
    [89.9, 90, false],
    [90, 90, true],
    [120, 100, true],
    [100, "none", false],
  ] as const)
    assert.equal(!!overQuota(quota(session(used)), limit, now), isOver);
  assert.equal(overQuota(undefined, 90, now), undefined);
  assert.equal(overQuota(quota(session(99, at(now))), 90, now), undefined);
  assert.equal(overQuota(quota(session(99, at(now - 1))), 90, now), undefined);
});

test("With several windows, the one that starts again last counts", () => {
  const week: QuotaWindow = {
    ...{ kind: "week", used: 91, resetsAt: at(now + day) },
  };
  for (const windows of [
    [session(99), week],
    [week, session(99)],
  ])
    assert.equal(overQuota(quota(...windows), 90, now), week);
  assert.equal(
    overQuota(quota(session(99), { ...week, used: 10 }), 90, now)!.kind,
    "session",
  );
});

test("A window without a reset counts for as long as it can last", () => {
  const month: QuotaWindow = { kind: "month", used: 100 };
  const one = quota(session(1), month);
  assert.equal(overQuota(one, 90, now), month);
  assert.equal(overQuota(one, 90, now + 30 * day), month);
  // The tool is silent since, and that month is over.
  assert.equal(overQuota(one, 90, now + 31 * day), undefined);
});

test("An account of another tool or provider is another account", () => {
  const one = quota(session(99));
  const all = { limit: 90, accounts: [one] };
  assert.equal(quotaOf(all, one), one);
  assert.equal(quotaOf(undefined, one), undefined);
  for (const other of [
    { orchestrator: "paseo" as const },
    { provider: "codex" as const },
    { account: "two" },
  ])
    assert.equal(quotaOf(all, { ...one, ...other }), undefined);
});

test("The reason names the tool, never the account", () => {
  const ref = { ...quota(), account: "me.example.com" };
  const note = quotaNote(ref, session(92.7));
  assert.equal(
    note,
    "The Claude Code account in Orca used 92% of its limit for the session.",
  );
});

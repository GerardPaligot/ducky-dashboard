import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isAbout,
  overQuota,
  quotaNote,
  quotaOf,
  quotaWarnings,
  usedAccounts,
  windowsOf,
} from "./quotas.ts";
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
    "The Claude account in Orca used 92% of its limit for the session.",
  );
});

const week = (used: number): QuotaWindow => ({
  ...{ kind: "week", used, resetsAt: at(now + day) },
});
const over = (quota: Quota, model?: string) =>
  overQuota(quota, 90, now, model)?.group;

test("A group is about a model that has all the words of one of its parts", () => {
  for (const [name, model, isIt] of [
    ["Fable", "claude-fable-5-2", true],
    ["Fable", "fable", true],
    ["Fable", "claude-opus-5-5", false],
    ["Claude and GPT models", "claude-opus-5-5", true],
    ["Claude and GPT models", "gpt-5.6-sol", true],
    ["Claude, GPT & Other", "other-2", true],
    ["GPT-5.3-Codex-Spark", "gpt-5.6-sol", false],
    ["GPT-5.3-Codex-Spark", "gpt-5.3-codex-spark", true],
    // Nothing that names a model.
    ["Models", "gpt-5.6-sol", false],
    ["5h", "gpt-5h", false],
  ] as const)
    assert.equal(isAbout(name, model), isIt, name + " · " + model);
});

test("The limit of a model holds back its starts, and one whose model nobody knows", () => {
  const one = {
    ...quota(session(3), week(10)),
    groups: [{ name: "Fable", windows: [week(100)] }],
  };
  assert.equal(over(one, "claude-fable-5-2"), "Fable");
  assert.equal(over(one), "Fable");
  assert.equal(over(one, "claude-opus-5-5"), undefined);
  // The one of the account always counts.
  const full = { ...one, windows: [week(95)] };
  assert.equal(overQuota(full, 90, now, "claude-opus-5-5")?.used, 95);
});

test("With only the limits of groups, the most used one counts for a model of none", () => {
  const one = {
    ...quota(),
    groups: [
      { name: "Gemini models", windows: [week(100)] },
      { name: "Claude and GPT models", windows: [week(20)] },
    ],
  };
  assert.equal(over(one, "claude-opus-5-5"), undefined);
  assert.equal(over(one, "gemini-4-pro"), "Gemini models");
  assert.equal(over(one, "sample-1"), "Gemini models");
  assert.deepEqual(
    windowsOf(one, "claude-opus-5-5").map((w) => w.group),
    ["Claude and GPT models"],
  );
});

test("A reason names the group of models, but only for a limit of a group", () => {
  assert.equal(
    quotaNote(quota(), { ...week(93), group: "Fable" }),
    "The Claude account in Orca used 93% of its limit for the week (Fable).",
  );
});

test("A start warns once about each account over the limit, except on another computer", () => {
  const over = { ...quota({ kind: "week", used: 97.6 }) };
  over.at = new Date().toISOString();
  const { orchestrator, provider } = over;
  const one = {
    accounts: {
      ...{ orchestrator, provider },
      account: { id: "one", name: "me@example.com" },
    },
    value: { model: "m" },
  };
  const warns = (accounts: ReturnType<typeof usedAccounts>, later = false) =>
    quotaWarnings(accounts, {
      ...{ quotas: { accounts: [over] }, limit: 90, later },
    }).map(({ text }) => text);
  const begins =
    "me@example.com used 97% of its limit for the week, and planned work waits from 90%. ";
  const silent = " Orca does not say when it starts again.";
  assert.deepEqual(warns(usedAccounts([one, one])), [
    begins + "The agent can stop before its work is done." + silent,
  ]);
  assert.deepEqual(warns(usedAccounts([one]), true), [
    begins +
      "If this is still so when it can start, it waits for the reset." +
      silent,
  ]);
  assert.deepEqual(warns(usedAccounts([{ ...one, computer: "far" }])), []);
  const known = usedAccounts([], { orchestrator, provider, account: "one" });
  assert.match(warns(known)[0], /^The account of this agent used 97%/);
  assert.deepEqual(usedAccounts([one], { orchestrator, provider }), []);
});

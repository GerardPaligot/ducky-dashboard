import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fillName, nameBlanks, pushTo, whyNotName } from "./branches.ts";
import { sentName, type SentName } from "./schema/branches.ts";

type Known = Parameters<typeof whyNotName>[1];

const why = (
  name: string,
  known: Partial<Known> = {},
  more: Partial<SentName> = {},
) => {
  const reason = whyNotName(
    { name, ...more },
    {
      ...{ existing: [], reserved: [], fallback: "main", titles: [], bots: [] },
      ...known,
    },
  );
  return reason && `${reason.why} ${reason.instead}`;
};

test("A good name has no refusal", () => {
  for (const name of [
    "fix/alex/round-total",
    // Its words are longer than a random one can be, and it has three digits.
    "feat/ABC-123-support-keyboard-shortcuts-in-lists",
    "round_total.v2",
    "a",
    "fix/#12-round",
    "main-menu",
  ])
    assert.equal(why(name), undefined, name);
});

test("A name that Git or a command cannot use is refused", () => {
  for (const name of [
    ...["/a", "a/", "a//b", "a..b", "a.", ".a", "a/.b", "-a", "a/b.lock"],
    ...["a.lock/b", "a b", "a~b", "a^b", "a:b", "a?b", "a*b", "a[b", "a\\b"],
    ...["a;b", "a`b", "a$b", "a'b", "a\nb", "a@{b", "é", "x".repeat(101)],
  ])
    assert.match(why(name) ?? "", /that Git accepts/, JSON.stringify(name));
  assert.equal(why("x".repeat(100)), undefined);
});

test("A name of Ducky or of a long-lived branch is refused, whatever its case", () => {
  assert.match(why("Ducky/fix")!, /that Ducky gives/);
  for (const name of ["next", "Main", "MASTER", "develop", "Staging", "HEAD"])
    assert.match(why(name, { fallback: "Next" })!, /long-lived/, name);
});

test("A name that is taken, or that is a folder of another one, is refused", () => {
  for (const taken of ["fix/total", "FIX/Total", "fix", "fix/total/more"]) {
    assert.match(why("fix/total", { existing: [taken] })!, /exists on origin/);
    assert.match(why("fix/total", { reserved: [taken] })!, /Another task/);
  }
  assert.equal(why("fix/total", { existing: ["fix/total-2"] }), undefined);
});

test("A name never gives a secret, a title or the ID of a private task away", () => {
  const titles = ["Refund the wrong invoices"];
  assert.match(why("fix/refund-the-wrong_invoices", { titles })!, /the name/i);
  assert.match(why("fix/ghp_" + "a1B2".repeat(8))!, /a secret/);
  const id = "1200000000000001";
  for (const taskId of [id, "asana:" + id]) {
    assert.match(why("fix/" + id, { taskId })!, /the ID of a task/);
    const own = { taskId: true } as const;
    assert.equal(why(`fix/${id}-total`, { taskId }, own), undefined);
    // Only its own.
    assert.match(
      why("fix/1200000000000002", { taskId }, own)!,
      /the ID of a task/,
    );
  }
});

test("Signs in a secret do not hide it, and long names of real words are fine", () => {
  for (const secret of [
    "aB3xQ9_Lm2Zt7-Kp4Rv8Wn1_Yc6Hd5Jf0G",
    "Qw7-eR2_tY9-uI4_oP1-aS6_dF3-gH8_jK5-lZ0",
    "9f86d081-884c7d65_9a2feaa0-c55ad015a3bf",
    // Its form is enough, without a digit.
    "ghp_" + "abcdefgh".repeat(2),
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOi-IxMjM0NTY3ODkwIn0",
  ])
    for (const name of [secret, "fix/" + secret, `fix/${secret}/total`])
      assert.match(why(name) ?? "", /a secret/, name);
  for (const name of [
    "feat/addSupportForKeyboardShortcutsInListsOnTheHomePage",
    "fix/oauth2-over-http2-with-sha256-on-ipv6-and-ipv4-for-ios18",
    // A commit is no secret.
    "revert-9f86d081884c7d659a2f",
    "fix/alex/2026-12-30-round-the-total-of-3-invoices-in-v2",
  ])
    assert.equal(why(name), undefined, name);
});

test("The author is a part of the name, and never a bot", () => {
  const bots = ["Fixer"];
  const by = (name: string, author: string) => why(name, { bots }, { author });
  assert.equal(by("fix/Alex/total", "alex"), undefined);
  assert.match(by("fix/total", "alex")!, /not in the name/);
  assert.match(by("fix/fixer/total", "fixer")!, /is a bot/);
  for (const [bot, author] of [
    ["Code Fairy", "code-fairy"],
    ["Bot 1", "bot_1"],
    ["Zoé", "zoe"],
  ])
    assert.match(
      why(`fix/${author}/x`, { bots: [bot] }, { author }) ?? "",
      /is a bot/,
    );
  // Only signs are no name.
  assert.equal(why("fix/-/x", { bots: ["Fairy"] }, { author: "-" }), undefined);
  for (const bot of ["claude", "Codex"])
    assert.match(why(`fix/${bot}/total`)!, /name of a bot/);
  assert.equal(why("fix/claude-settings"), undefined);
});

test("A reason never repeats the name", () => {
  const name = "fix/zebra";
  for (const reason of [
    why(name + "..", {}),
    why(name, { existing: [name] }),
    why(name, { reserved: [name] }),
    why(name, {}, { author: "giraffe" }),
    why(name, { bots: ["zebra"] }, { author: "zebra" }),
    why(name, { fallback: name }),
  ])
    assert.doesNotMatch(reason!, /zebra|giraffe/);
});

test("Only a plain name goes in a command", () => {
  assert.equal(
    pushTo("fix/a"),
    "Push with `git push origin HEAD:refs/heads/fix/a`",
  );
  assert.match(pushTo(nameBlanks.remote), /^Push with `git push origin/);
  assert.equal(
    pushTo("fix/$(x)"),
    "Push your HEAD only to the branch `fix/$(x)` of origin",
  );
});

test("What Ducky fills in is taken as it is", () => {
  const known = { address: "http://a", key: "$&" };
  assert.equal(
    fillName(`${nameBlanks.key} ${nameBlanks.address}`, known),
    "$& http://a",
  );
});

test("A request with anything else is not read", () => {
  assert.ok(sentName.safeParse({ name: "a", taskId: true }).success);
  for (const wrong of [{}, { name: "" }, { name: "a", more: 1 }])
    assert.ok(!sentName.safeParse(wrong).success);
});

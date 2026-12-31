import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { accountThere, type Found, findThere } from "./accounts-there.ts";
import { ownerOf } from "./account-owner.ts";
import { type KnownAccount } from "./orchestrators/index.ts";
import { type Services } from "./services.ts";

const account = (
  id: string,
  owner?: string,
  more: Partial<KnownAccount> = {},
): KnownAccount => ({ id, name: id, usable: true, owner, ...more });

const usual = { usual: true } as const;
const signedOut = { usable: false };
const unread = { usable: false, unread: true };
const unlisted = { unlisted: true } as const;
const [me, atWork] = ["one", "two"].map((o) =>
  ownerOf("claude", "me@example.com", o),
);
const mine = account("mac", me);
const allowed = { owner: me, other: "b", otherOwner: "you" };

const shown = (found: Found) => [
  found.state,
  "account" in found ? found.account.id : undefined,
];

const cases: [
  what: string,
  ...asked: Parameters<typeof findThere>,
  expected: [state: string, id?: string],
][] = [
  [
    "The same account has another ID",
    mine,
    [account("b", me)],
    undefined,
    ["same", "b"],
  ],
  [
    "The one that its tool uses goes first",
    mine,
    [account("a", me), account("b", me, usual)],
    undefined,
    ["same", "b"],
  ],
  [
    "One email in two organizations is two accounts",
    mine,
    [account("b", atWork, usual)],
    undefined,
    ["missing"],
  ],
  [
    "The active account never takes its place",
    mine,
    [account("b", "you", usual)],
    undefined,
    ["missing"],
  ],
  [
    "It is signed out",
    mine,
    [account("a", me, signedOut), account("b", "you", usual)],
    undefined,
    ["signedOut"],
  ],
  [
    "One that cannot be read can be the right one",
    mine,
    [account("a", undefined, unread), account("b", "you")],
    allowed,
    ["unread"],
  ],
  [
    "Another one is allowed",
    mine,
    [account("a", me, signedOut), account("b", "you")],
    allowed,
    ["allowed", "b"],
  ],
  [
    "The same account goes before the allowed one",
    mine,
    [account("b", "you"), account("a", me)],
    allowed,
    ["same", "a"],
  ],
  [
    "The allowed one is signed out",
    mine,
    [account("b", "you", signedOut)],
    allowed,
    ["missing"],
  ],
  [
    "The allowed ID is of somebody else now",
    mine,
    [account("b", "they")],
    allowed,
    ["missing"],
  ],
  [
    "The ID of this Mac is of somebody else now",
    account("mac", atWork),
    [account("b", "you")],
    allowed,
    ["missing"],
  ],
  [
    "Nobody knows whose it is",
    account("mac"),
    [account("b")],
    undefined,
    ["missing"],
  ],
  [
    "Nobody knows whose it is, and the owner allowed one",
    account("mac"),
    [account("b")],
    { owner: undefined, other: "b", otherOwner: undefined },
    ["allowed", "b"],
  ],
  [
    "Its tool lists no accounts",
    account("active", undefined, unlisted),
    [account("a"), account("b", "you", usual)],
    undefined,
    ["usual", "b"],
  ],
  [
    "Its tool lists no accounts, and none is the usual one",
    account("active", undefined, unlisted),
    [account("a")],
    undefined,
    ["missing"],
  ],
];
for (const [what, here, there, standIn, [state, id]] of cases)
  test(what, () =>
    assert.deepEqual(shown(findThere(here, there, standIn)), [state, id]),
  );

const computer = "computer-1a2b3c4d";

// The same tool on this Mac and there. An error is a list that cannot be read.
function world(
  here: KnownAccount[] | Error,
  there: KnownAccount[] | Error,
  missing?: string,
) {
  const services = {
    computers: { nameOf: () => "Linux" },
    orchestrators: [
      {
        id: "paseo",
        async accounts(_: string, on?: string) {
          const found = on ? there : here;
          if (found instanceof Error) throw found;
          return found;
        },
      },
    ],
    tools: {
      ...{ refresh: async () => {}, offers: () => false },
      missing: (_: unknown, where: { computer?: string }) =>
        where.computer && missing ? { reason: missing } : undefined,
    },
  } as unknown as Services;
  const ref = { orchestrator: "paseo", provider: "claude" } as const;
  return async (id: string, bot?: string) => {
    const found = await accountThere(services, ref, id, computer, { bot });
    return "problem" in found ? [found.state, found.problem] : [found.state];
  };
}

const named = account("mac", me, { name: "me@example.com" });

test("Each reason names the tool, the bot and the computer, and never the account", async () => {
  const of = (there: KnownAccount[]) => world([named], there)("mac", "Fixer");
  const answers = [
    await of([]),
    await of([account("a", me, signedOut)]),
    await of([account("a", undefined, unread)]),
  ];
  assert.deepEqual(answers, [
    [
      "missing",
      "The Claude account of Fixer is not on Linux. Sign in to it there, or allow another one in Settings, under Computers.",
    ],
    [
      "signedOut",
      "The Claude account of Fixer is signed out on Linux. Sign in to it there, or allow another one in Settings, under Computers.",
    ],
    [
      "unread",
      "Ducky could not read the Claude accounts on Linux. Nothing was started.",
    ],
  ]);
  assert.ok(!JSON.stringify(answers).includes("@"));
  assert.match((await world([named], [])("mac"))[1]!, /^The Claude account is/);
});

test("What this Mac does not say, or does not have any more, starts nothing", async () => {
  const there = [account("a", me)];
  for (const here of [Error("private"), [account("mac", undefined, unread)]])
    assert.deepEqual(await world(here, there)("mac"), [
      "unread",
      "Ducky could not read the Claude accounts of this Mac. Nothing was started.",
    ]);
  assert.deepEqual(await world([named], there)("gone", "Fixer"), [
    "missing",
    "The Claude account of Fixer is not on this Mac any more. Choose another one.",
  ]);
});

test("A tool that is missing there keeps its own reason, before any other one", async () => {
  const reason = "On Linux: Paseo does not have Claude now.";
  for (const here of [[named], Error("private")])
    assert.deepEqual(await world(here, Error("private"), reason)("mac"), [
      "noTool",
      reason,
    ]);
});

test("Accounts that cannot be read there are not missing", async () => {
  assert.deepEqual(await world([named], Error("private"))("mac"), [
    "unread",
    "Ducky could not read the Claude accounts on Linux. Nothing was started.",
  ]);
});

test("A tool that does not say whose its accounts are offers no sign-in", async () => {
  const unknown = account("mac", undefined, { name: "Codex" });
  assert.deepEqual(await world([unknown], [account("a")])("mac", "Fixer"), [
    "missing",
    "Paseo does not say whose the Claude account of Fixer is, so Ducky cannot find it on Linux. Allow one in Settings, under Computers.",
  ]);
});

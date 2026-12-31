import { z } from "zod";
import { computerId } from "../places.ts";
import { account, accountId, thereState } from "./accounts.ts";
import { text } from "./basics.ts";
import { accountRef } from "./quotas.ts";

// Whether a computer has the tool, the account and the model of a bot.
export const setupAnswer = z.object({
  // `away` when it does not answer, so nothing was checked.
  state: z.enum([...thereState.options, "away"]),
  // The account that a start uses there.
  name: text.optional(),
  problem: text.optional(),
});

export type SetupAnswer = z.infer<typeof setupAnswer>;

// The account that takes the place of one of this Mac on another computer. `account` is the
// one of this Mac, and `other` has the ID that it has there. null removes it.
export const standInRequest = accountRef
  .extend({ computer: computerId, other: accountId.nullable() })
  .strict();

export type StandInRequest = z.infer<typeof standInRequest>;

const standInRow = accountRef.extend({
  // Absent when this Mac does not have it any more, or could not say it.
  name: text.optional(),
  state: thereState,
  // The one that the owner allowed.
  other: accountId.optional(),
  // Those that can be used there.
  choices: z.array(account),
  problem: text.optional(),
});

export type StandInRow = z.infer<typeof standInRow>;

export const standInList = z.object({ rows: z.array(standInRow) });

export type StandInList = z.infer<typeof standInList>;

import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { bot } from "./bots.ts";

// Where My team is kept, among the checkouts. A checkout has a path, so none has this ID.
export const teamId = "my-team";

const { id, instructions, name, settings } = bot.shape;

// Copies the bots of a project to My team, or those of My team to a project.
export const copyRequest = z
  .strictObject({
    from: resourceId,
    to: resourceId,
    // What the form showed of both. See `versionOf` in `shared/team.ts`.
    seen: text.regex(/^[a-z0-9]{1,32}$/),
    // The ones to copy, as the owner left them in the form.
    bots: z
      .array(
        z.strictObject({
          from: id,
          // The form chooses it once, so that asking again makes no second copy.
          id,
          ...{ instructions, name, settings },
        }),
      )
      .min(1)
      .max(100),
  })
  .refine(({ from, to }) => (from === teamId) !== (to === teamId))
  .refine(({ bots }) => new Set(bots.map((b) => b.id)).size === bots.length)
  .refine(({ bots }) => new Set(bots.map((b) => b.from)).size === bots.length);

export type CopyRequest = z.infer<typeof copyRequest>;

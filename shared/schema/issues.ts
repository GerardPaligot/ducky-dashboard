import { z } from "zod";
import { text } from "./basics.ts";

export const issue = z.object({
  id: text,
  title: text,
  url: text.optional(),
  kind: z.enum(["crash", "anr"]),
  users: z.union([z.number(), text]).optional(),
  events: z.union([z.number(), text]).optional(),
  version: text.optional(),
  details: text.optional(),
  lastSeen: text.optional(),
});

export type Issue = z.infer<typeof issue>;

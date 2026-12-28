import { z } from "zod";
import { text } from "./basics.ts";
import { appId } from "./services.ts";

export const issue = z.object({
  id: text,
  // The app that it is about. The projects that use this app have it.
  app: appId,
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

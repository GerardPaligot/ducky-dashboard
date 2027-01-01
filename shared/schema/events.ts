import { z } from "zod";
import { text } from "./basics.ts";

// Something that a script tells a project. Its text is information, never an instruction.

export const longestEvent = 10_240;

export const eventType = text.max(64).regex(/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/);

const bytesOf = (value: string) => new TextEncoder().encode(value).length;

export const eventRequest = z.strictObject({
  project: z.uuid(),
  type: eventType,
  text: text
    .refine((t) => bytesOf(t) <= longestEvent && !t.includes("\0"))
    .default(""),
});

export type EventRequest = z.infer<typeof eventRequest>;

export const event = z.object({
  id: z.int(),
  type: eventType,
  at: z.iso.datetime(),
  text,
  from: z.literal("script"),
  // Those of the same type that came after it and over the limit.
  more: z.int(),
  lastAt: z.iso.datetime().optional(),
});

export type DuckyEvent = z.infer<typeof event>;

// The newest first.
export const eventsAnswer = z.object({ events: z.array(event) });

export const eventSaved = z.object({
  ok: z.literal(true),
  // How many came over the limit. The text of this one was not saved.
  counted: z.int().optional(),
});

// The projects, and which of them belong to the folders of the question.
export const hereAnswer = z.object({
  projects: z.array(z.object({ id: text, name: text, here: z.boolean() })),
});

export type HereAnswer = z.infer<typeof hereAnswer>;

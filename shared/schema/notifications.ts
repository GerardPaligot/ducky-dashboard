import { z } from "zod";

export const notificationChoices = z.strictObject({
  agents: z.boolean(),
  prs: z.boolean(),
  // Titles pass through Apple's or Google's servers, encrypted.
  titles: z.boolean(),
  // Tell this device again about what still waits. Absent means on, and in a request that
  // nothing changes.
  remind: z.boolean().optional(),
});

export type NotificationChoices = z.infer<typeof notificationChoices>;

export const notificationSettings = z.object({
  key: z.string(),
  // Absent when this device receives nothing.
  choices: notificationChoices.optional(),
});

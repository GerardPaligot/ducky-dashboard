import { z } from "zod";

export const devices = z.array(
  z.object({ id: z.uuid(), name: z.string(), pairedAt: z.iso.datetime() }),
);

export type Device = z.infer<typeof devices>[number];

export const deviceSettings = z.object({
  // Absent when remote access is off.
  origin: z.string().optional(),
  devices,
});

export const pairingKey = z.object({
  key: z.string(),
  expiresAt: z.iso.datetime(),
});

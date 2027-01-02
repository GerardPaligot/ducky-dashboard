// The paired devices, such as a phone. Only the answer of `device-pair` ever has a key. See
// `.agents/docs/flows/setup.md`.
import { z } from "zod";
import { changeLine } from "../../shared/allowed.ts";
import { pairingKey } from "../../shared/schema/devices.ts";
import {
  notificationChoices,
  notificationNames,
  type NotificationChoices,
} from "../../shared/schema/notifications.ts";
import { text } from "../../shared/schema/basics.ts";
import { defineShared, type Action } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { lookAgain, lookAt, lookFor, seenOf } from "../setup/again.ts";
import { onOff } from "../setup/setting.ts";
import { keyLifetime } from "../storage/devices.ts";
import { named } from "./common.ts";
import { madeDraft, onOff as switched, wrong } from "./doing.ts";

const ofDucky = { command: "device", place: "ducky" } as const;

const find = ({ devices }: Context, wanted: string) =>
  named(devices.list(), wanted, "device");

const choicesOf = ({ devices }: Context, id: string) =>
  devices.subscriptions().find((s) => s.deviceId === id)?.choices;

const pair = defineShared({
  ...{ ...ofDucky, name: "device-pair", needsCode: true, values: [] },
  ...{ path: "/api/devices/key", input: z.strictObject({}) },
  about: "Makes a key that pairs one device.",
  async draft({ publicOrigin }) {
    if (!publicOrigin) throw wrong("Remote access is off.");
    return madeDraft("/api/devices/key", {
      request: {},
      title: "Makes a key for one new device.",
      lines: [
        `It works once, for ${keyLifetime / 60_000} minutes, and replaces a key from before.`,
        "Enter it at " + publicOrigin,
      ],
      warnings: [
        "Who has this key gets the whole page of Ducky on their device.",
      ],
      target: "device key",
      done: "Made a key for one new device. Ducky shows it only once. If you lost it, run ducky device pair again.",
    });
  },
  once({ body }) {
    const { data } = pairingKey.safeParse(body);
    return data && { text: data.key, until: data.expiresAt };
  },
  // A key is only in the memory of Ducky, so none works after a stop.
  happened: async () => "nothing",
});

const of = z.object({ id: text });

const remove = defineShared({
  ...{ ...ofDucky, name: "device-remove", needsCode: true },
  ...{ path: "/api/devices/remove", values: ["device"] },
  about: "Removes a paired device. It cannot use Ducky any more.",
  input: z.strictObject({ device: text }),
  async draft(ducky, _, { device }) {
    const { id, name, pairedAt } = find(ducky, device);
    return madeDraft("/api/devices/remove", {
      request: { id },
      title: `Removes ${name}.`,
      lines: ["Paired: " + pairedAt, "It cannot use Ducky any more."],
      seen: lookFor({ id }),
      ...{ target: "device " + id, done: `Removed ${name}.` },
    });
  },
  happened: lookAt(of, ({ devices }, { id }) =>
    devices.list().some((d) => d.id === id) ? "nothing" : "done",
  ),
});

const choice = notificationChoices.keyof();

const notifications = defineShared({
  ...{ ...ofDucky, name: "device-notifications", needsCode: false },
  asks: true,
  ...{ path: "/api/devices/notifications" },
  about: `Changes what a device is told: ${choice.options.join(", ")} with on or off, or only off for nothing at all.`,
  values: ["device", "choice", "on?"],
  input: z.strictObject({
    device: text,
    choice: z.enum([...choice.options, "off"]),
    on: switched.optional(),
  }),
  async draft(ducky, _, { choice, device, on }) {
    const { id, name } = find(ducky, device);
    if (choice === "off" ? on !== undefined : on === undefined)
      throw wrong("Give a choice with on or off, or only off for all of them.");
    const now = choicesOf(ducky, id);
    if (!now)
      throw wrong(
        "This device receives nothing. Only its own page can turn them on.",
      );
    const next: NotificationChoices | null =
      choice === "off" ? null : { ...now, [choice]: on };
    const line =
      choice === "off"
        ? `${name} gets no notification any more.`
        : changeLine(
            `${notificationNames[choice]} on ${name}`,
            ...([onOff(now[choice]), onOff(on)] as const),
          );
    return madeDraft("/api/devices/notifications", {
      request: { id, choices: next },
      asks: on || !next || undefined,
      title: `Changes the notifications of ${name}.`,
      lines: [line],
      warnings: !next
        ? ["Only the page of the device can turn them on again."]
        : on && choice === "titles"
          ? [
              "The titles then pass through the servers of Apple or Google, encrypted.",
            ]
          : [],
      seen: seenOf({ id }, now, next),
      ...{ target: "notifications " + id, done: line },
    });
  },
  happened: lookAgain(of, (ducky, { id }) => choicesOf(ducky, id)),
});

export const deviceActions: Action[] = [pair, remove, notifications];

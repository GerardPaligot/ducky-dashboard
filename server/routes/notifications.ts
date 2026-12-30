import { z } from "zod";
import { notificationChoices } from "../../shared/schema/notifications.ts";
import { subscription } from "../push.ts";
import { ok, refuse, type Routes } from "../route.ts";

const request = z
  .strictObject({ subscription, choices: notificationChoices })
  .nullable();

const access = { only: "device" } as const;

export const notifications: Routes = ({ devices, notify }) => {
  const choicesOf = (deviceId: string) =>
    devices.subscriptions().find((s) => s.deviceId === deviceId)?.choices;
  return [
    {
      method: "GET",
      path: "/api/notifications",
      access,
      answer: ({ device }) =>
        ok({
          key: devices.pushKeys().publicKey,
          choices: choicesOf(device!.id),
        }),
    },
    {
      method: "POST",
      path: "/api/notifications",
      touches: "ducky",
      access,
      async answer({ device, value }) {
        const { id } = device!;
        const parsed = request.safeParse(value);
        if (!parsed.success)
          return refuse(400, "This browser's notifications are not supported.");
        if (!parsed.data) {
          devices.unsubscribe(id);
          return ok();
        }
        const { subscription: to, choices } = parsed.data;
        if (
          !choicesOf(id) &&
          !(await notify(to, {
            title: "Notifications are on",
            body: "Ducky will tell you here when something needs you.",
            path: "/#devices",
          }).catch(() => false))
        )
          return refuse(
            502,
            "The notification service did not accept this device. Try again.",
          );
        devices.subscribe(id, to, choices);
        return ok();
      },
    },
  ];
};

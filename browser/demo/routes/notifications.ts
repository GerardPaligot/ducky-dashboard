import { type NotificationChoices } from "../../../shared/schema/notifications.ts";
import { type Call, type Route } from "../route.ts";

let choices: NotificationChoices | undefined;

export const notifications: Route[] = [
  {
    method: "GET",
    path: "/api/notifications",
    answer: () => ({ key: "", choices }),
  },
  {
    method: "POST",
    path: "/api/notifications",
    answer({ value }: Call<{ choices: NotificationChoices } | null>) {
      choices = value?.choices && { ...choices, ...value.choices };
    },
  },
];

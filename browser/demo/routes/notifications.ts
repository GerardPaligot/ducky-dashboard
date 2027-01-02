import { type NotificationChoices } from "../../../shared/schema/notifications.ts";
import { type Call, type Route } from "../route.ts";

let choices: NotificationChoices | undefined;

export const notifications: Route[] = [
  {
    call: "notifications",
    answer: () => ({ key: "", choices }),
  },
  {
    call: "change-notifications",
    answer({ value }: Call<{ choices: NotificationChoices } | null>) {
      choices = value?.choices && { ...choices, ...value.choices };
    },
  },
];

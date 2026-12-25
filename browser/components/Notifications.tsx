import { useMutation, useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import {
  notificationSettings,
  type NotificationChoices,
} from "../../shared/schema/notifications.ts";
import { demoMode, read, send } from "../lib/connection.ts";

const path = "/api/notifications";

const initial: NotificationChoices = { agents: true, prs: true, titles: false };

const options: [keyof NotificationChoices, string, string][] = [
  [
    "agents",
    "Agents",
    "An agent finishes, fails or needs input. A planned agent starts or needs you.",
  ],
  [
    "prs",
    "Pull requests",
    "CI fails, changes are requested or your review is requested.",
  ],
  [
    "titles",
    "Show titles",
    "Include the title of the agent or pull request. It can appear on your lock screen.",
  ],
];

const supported =
  demoMode ||
  ("serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window);

// iPadOS says it is a Mac, but no Mac has a touch screen.
const apple =
  /iPhone|iPad/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

const bytes = (key: string) =>
  Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
    c.codePointAt(0)!,
  );

const current = async () =>
  (await navigator.serviceWorker.getRegistration())?.pushManager
    .getSubscription()
    .then((s) => s ?? undefined);

async function subscribe(key: string) {
  // Safari asks only when this comes first after the click.
  if ((await Notification.requestPermission()) !== "granted")
    throw new Error(
      "Notifications are blocked. Allow them for Ducky in this device's settings.",
    );
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  const subscription =
    (await pushManager.getSubscription()) ??
    (await pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: bytes(key),
    }));
  return {
    endpoint: subscription.endpoint,
    keys: subscription.toJSON().keys,
  };
}

// What the browser itself does. The demo must not ask it for anything.
const browser = demoMode
  ? {
      receives: async () => true,
      subscribe: async () => undefined,
      unsubscribe: async () => {},
    }
  : {
      receives: async () => !!(await current()),
      subscribe,
      unsubscribe: async () => void (await (await current())?.unsubscribe()),
    };

export function Notifications() {
  const settings = useQuery({
    queryKey: ["notifications"],
    enabled: supported,
    queryFn: async ({ signal }) => {
      const { key, choices } = await read(path, notificationSettings, {
        signal,
      });
      // The browser can drop its side without telling the Mac.
      return {
        key,
        choices: (await browser.receives()) ? choices : undefined,
      };
    },
  });
  const change = useMutation({
    mutationFn: async (choices: NotificationChoices | undefined) => {
      if (choices) {
        const subscription = await browser.subscribe(settings.data!.key);
        await send(path, { subscription, choices });
      } else {
        await send(path, null);
        await browser.unsubscribe();
      }
    },
    onSettled: () => settings.refetch(),
  });
  const choices = settings.data?.choices;
  return (
    <>
      <h2 className="mt-6">
        Notifications
        <code>{choices ? "On" : "Off"}</code>
      </h2>
      {!supported ? (
        <p className="muted">
          {apple
            ? "Add Ducky to your Home Screen first: in Safari, choose Share, then Add to Home Screen. Open Ducky from there, pair it once more and come back to this page."
            : "This browser cannot show notifications."}
        </p>
      ) : (
        <>
          <p className="muted">
            This device is told when something needs you, even when Ducky is
            closed. Your Mac must be awake.
          </p>
          {choices && (
            <div className="panel notification-choices">
              {options.map(([id, label, text]) => (
                <label key={id} className="row select-project">
                  <input
                    type="checkbox"
                    checked={choices[id]}
                    disabled={change.isPending}
                    onChange={(e) =>
                      change.mutate({ ...choices, [id]: e.target.checked })
                    }
                  />
                  <span>
                    <b>{label}</b>
                    <small>{text}</small>
                  </span>
                </label>
              ))}
            </div>
          )}
          {settings.isError && (
            <p role="alert" className="failed">
              Cannot read the notification settings.
            </p>
          )}
          {change.isError && (
            <p role="alert" className="failed">
              {change.error.message}
            </p>
          )}
          <div className="flex justify-end mt-4">
            <button
              className="secondary"
              disabled={change.isPending || !settings.data}
              onClick={() => change.mutate(choices ? undefined : initial)}
            >
              <Bell />
              {choices ? "Turn off" : "Turn on notifications"}
            </button>
          </div>
        </>
      )}
    </>
  );
}

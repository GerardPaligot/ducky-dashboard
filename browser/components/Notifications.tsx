import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import {
  notificationSettings,
  type NotificationChoices,
} from "../../shared/schema/notifications.ts";
import { useChoices, useClick, useOff } from "../lib/clicking.ts";
import { demoMode, read } from "../lib/connection.ts";
import { browser } from "../lib/push.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { ActButton, Reason } from "./ui.tsx";

const path = "/api/notifications";

const initial: NotificationChoices = { agents: true, prs: true, titles: false };

const options: [keyof NotificationChoices, string, string][] = [
  [
    "agents",
    "Agents",
    "An agent finishes, fails or needs input. A planned agent starts or needs you.",
  ],
  [
    "remind",
    "Remind me",
    "Ducky tells you again after 15 minutes and after 4 hours, not between 22:00 and 8:00.",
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

const on = ["Notifications"];
const scope = "notices";

export function Notifications() {
  const last = useChoices("notices").at(-1)?.choices;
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
    select: (data) =>
      data.choices && last ? { ...data, choices: last } : data,
  });
  const act = useClick();
  const off = useOff(on);
  function save(choices?: NotificationChoices, isChange = false) {
    // In the click itself, because Safari asks only then.
    const asked = choices && browser.subscribe(settings.data!.key);
    asked?.catch(() => {});
    act({
      ...{ kind: "notices", title: "Notifications", scope },
      ...{ on: isChange ? [] : on, request: { choices, isChange } },
      first: asked && (async () => ({ subscription: await asked })),
    });
  }
  const choices = settings.data?.choices;
  return (
    <>
      <h2>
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
                    checked={choices[id] ?? true}
                    disabled={id === "remind" && !choices.agents}
                    onChange={(e) =>
                      save({ ...choices, [id]: e.target.checked }, true)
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
          <ClickNote on={[...on, scope]} />
          <div className="flex justify-end mt-4">
            <ActButton
              className="secondary"
              disabled={!settings.data}
              off={off}
              onClick={() => save(choices ? undefined : initial)}
            >
              <Bell />
              {choices ? "Turn off" : "Turn on notifications"}
            </ActButton>
          </div>
          <Reason>{off}</Reason>
        </>
      )}
    </>
  );
}

import { compare } from "./activity.ts";
import { type Context } from "./context.ts";
import { messageFor } from "./push.ts";

// Finds what changed since the last time, and tells the paired devices.
export async function observe(ducky: Context) {
  const { activity, backups, devices, planner, services } = ducky;
  backups.keepDaily();
  // First, so that what it starts or stops is in this refresh. A source that
  // fails below must not hold it back either.
  await planner
    .tick()
    .catch(() =>
      process.stderr.write("Ducky could not check the planned agents.\n"),
    );
  const catalog = await ducky.view();
  const data = await ducky.overview(catalog);
  const { seen, found } = await compare(
    activity.seen(),
    data,
    services.readPRState,
  );
  activity.save(seen, found);
  if (!ducky.publicOrigin) return;
  await Promise.all(
    devices.subscriptions().map(async ({ deviceId, to, choices }) => {
      const message = messageFor(found, choices);
      if (!message) return;
      try {
        if (!(await ducky.notify(to, message))) devices.unsubscribe(deviceId);
      } catch {
        process.stderr.write("A notification could not be sent.\n");
      }
    }),
  );
}

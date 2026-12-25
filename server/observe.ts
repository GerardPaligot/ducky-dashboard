import { compare } from "./activity.ts";
import { type Context } from "./context.ts";
import { messageFor } from "./push.ts";

// Finds what changed since the last time, and tells the paired devices.
export async function observe(ducky: Context) {
  const {
    activity,
    backups,
    devices,
    overview,
    planner,
    plans,
    projects,
    services,
  } = ducky;
  backups.keepDaily();
  const planned = () => JSON.stringify([plans.list(), projects.planned()]);
  const before = planned();
  // First, so that what it starts or stops is in this refresh. A source that
  // fails below must not hold it back either.
  await planner
    .tick()
    .catch(() =>
      process.stderr.write("Ducky could not check the planned agents.\n"),
    );
  // A plan can wait for days, and pages keep their result meanwhile.
  if (planned() !== before) ducky.changed();
  let data = await overview.recent();
  // This refresh may have found lists that expired. The news is in the new ones.
  if (await services.arrived()) data = await overview.next();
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

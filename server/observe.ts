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
    workflowEngine,
    workflows,
  } = ducky;
  backups.keepDaily();
  const started = () =>
    JSON.stringify([plans.list(), projects.unattended(), workflows.runs()]);
  const before = started();
  // First, so that what it starts or stops is in this refresh. A source that
  // fails below must not hold it back either.
  await planner
    .tick()
    .catch(() =>
      process.stderr.write("Ducky could not check the planned agents.\n"),
    );
  await workflowEngine
    .tick()
    .catch(() =>
      process.stderr.write("Ducky could not check the workflows.\n"),
    );
  // Both can wait for days, and pages keep their result meanwhile.
  if (started() !== before) ducky.changed();
  let data = await overview.recent();
  // This refresh may have found lists that expired. The news is in the new ones.
  if (await services.arrived()) data = await overview.next();
  const { seen, found } = await compare(
    activity.seen(),
    data,
    services.readPRState,
    projects.inDoubt(),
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

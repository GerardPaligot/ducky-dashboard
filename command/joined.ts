// The service of a computer that joined with `ducky join`. It keeps a connection to its Ducky,
// which starts agents through it.
import { stay } from "../server/relay/computer.ts";
import { filesIn, openLog, readPairing, textOf } from "./joined-files.ts";
import { serveJoined } from "./joined-serve.ts";

const files = filesIn();
const first = textOf(files.pairing);
const saved = readPairing(files);
if (saved && saved.kind !== "run") {
  console.error("This pairing is not for a computer that runs agents.");
  process.exit(1);
}
// `ducky leave` removed it.
if (!saved) process.exit(0);

const log = openLog(files);
const serving = new Set<ReturnType<typeof serveJoined>>();
log.note("service started");

const connection = stay(saved, {
  connected(checked) {
    log.note("connected to " + saved.ducky.replace(/\p{Cc}/gu, "?"));
    const one = serveJoined(checked, { log });
    serving.add(one);
    void one.ended.then(() => serving.delete(one));
    void checked.ended.then(() => log.note("connection ended"));
  },
  changed() {},
});

let isEnding = false;
async function end() {
  if (isEnding) return;
  isEnding = true;
  connection.close();
  await Promise.all([...serving].map((one) => one.stop()));
  log.flush();
  log.note("service stopped");
  process.exit(0);
}

process.on("SIGTERM", () => void end());
// Another pairing needs a new start too.
setInterval(() => {
  log.look();
  if (textOf(files.pairing) !== first) void end();
}, 2_000);

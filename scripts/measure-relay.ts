// Times a question and its answer through a real relay and its encryption, and through a
// direct TCP connection, in turn and in one process, so that both meet the same load. All on
// 127.0.0.1: the network of the owner comes on top. `npx tsx scripts/measure-relay.ts`
import { once } from "node:events";
import { availableParallelism, loadavg } from "node:os";
import { connect, createServer, type AddressInfo } from "node:net";
import { join as joinPath } from "node:path";
import { performance } from "node:perf_hooks";
import { type Duplex } from "node:stream";
import { setTimeout as wait } from "node:timers/promises";
import { createRelay } from "../relay/relay.ts";
import { readSettings } from "../relay/settings.ts";
import { join, stay } from "../server/relay/computer.ts";
import { openRelay, type Checked } from "../server/relay/index.ts";
import { folder } from "../testing/folder.ts";

const small = { name: "200 bytes", size: 200, rounds: 1_000, pause: 0 };
// The pause keeps it below the bytes that the relay lets through in a second.
const large = { name: "3 MB", size: 3_000_000, rounds: 30, pause: 150 };

// A question is the length of its answer.
function answer(stream: Duplex) {
  stream.on("data", (part: Buffer) =>
    stream.write(Buffer.alloc(part.readUInt32BE(), "a")),
  );
}

async function ask(stream: Duplex, size: number) {
  const question = Buffer.alloc(4);
  question.writeUInt32BE(size);
  const from = performance.now();
  await new Promise<void>((resolve) => {
    let left = size;
    const read = (part: Buffer) => {
      left -= part.length;
      if (left > 0) return;
      stream.off("data", read);
      resolve();
    };
    stream.on("data", read);
    stream.write(question);
  });
  return performance.now() - from;
}

async function openDirect() {
  const server = createServer({ noDelay: true }, answer).listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const socket = connect({ port, host: "127.0.0.1", noDelay: true });
  await once(socket, "connect");
  return socket;
}

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}

async function openThroughRelay() {
  const dbPath = joinPath(folder("measure"), "projects.sqlite");
  const ducky = openRelay({ dbPath, note: () => {} });
  const port = await freePort();
  // Its address is part of the key, so it comes first.
  ducky.use("http://127.0.0.1:" + port);
  const [, address] = ducky.look().allow.split("=");
  const relay = createRelay(readSettings({ RELAY_ALLOW: address }), () => {});
  relay.server.listen(port, "127.0.0.1");
  await once(relay.server, "listening");
  while (ducky.look().state !== "ready") await wait(10);
  ducky.listen("use", ({ stream }) => answer(stream));
  const saved = await join(ducky.offer("use").link, {
    ...{ name: "Measure", agree: () => true, save: () => {} },
  });
  const { stream } = await new Promise<Checked>((connected) =>
    stay(saved, { connected, changed: () => {} }),
  );
  return stream;
}

const at = (sorted: number[], part: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))];

const ways = {
  direct: await openDirect(),
  relay: await openThroughRelay(),
};
const load = loadavg()[0].toFixed(1);
console.log(
  `Node ${process.version}, ${availableParallelism()} cores, load ${load}. Times in ms.`,
);
for (const { name, size, rounds, pause } of [small, large]) {
  const times = { direct: [] as number[], relay: [] as number[] };
  // The first ones also compile the code.
  for (let i = 0; i < 5; i++)
    for (const stream of Object.values(ways)) await ask(stream, size);
  await wait(1_000);
  for (let i = 0; i < rounds; i++) {
    for (const way of ["direct", "relay"] as const)
      times[way].push(await ask(ways[way], size));
    if (pause) await wait(pause);
  }
  const medians = Object.entries(times).map(([way, all]) => {
    const sorted = all.sort((a, b) => a - b);
    const [median, late] = [at(sorted, 0.5), at(sorted, 0.95)];
    console.log(
      `${name}, ${way}: median ${median.toFixed(2)}, 95% ${late.toFixed(2)}, slowest ${sorted.at(-1)!.toFixed(2)} (${rounds} times)`,
    );
    return median;
  });
  console.log(
    `${name}, added to the median: ${(medians[1] - medians[0]).toFixed(2)}`,
  );
}
process.exit(0);

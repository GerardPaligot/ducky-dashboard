# The relay

Paired computers reach Ducky through a small program on a server of the owner. Ducky and each computer call it, so no port is open at home. It joins two connections and copies bytes. Inside them, the two computers speak TLS 1.3 with a key that only they know.

- `relay/` is that program. It runs alone in a container, so it imports only Node, `ws` and its own files. `wire.ts` has what both sides agree on.
- `server/relay/index.ts` is the side of Ducky, and the only file of this folder that the rest of `server/` imports.
- `server/relay/computer.ts` is the side of the other computer. It imports nothing of `server/` outside its folder. `command/join.ts` pairs with it, and the service `command/joined.ts` stays with it. `command/` also uses `link.ts` for the error of a wrong link, `times.ts`, and `pairing.ts` for the form of what it saves.

## What stops each attacker

| Who                             | What stops them                                                                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The relay                       | Sees addresses, times, sizes and which pairing connects. A message that is changed, repeated, moved or missing ends the connection. Without the key, it can play neither side. |
| A former relay                  | Each address of a relay gets another key, made from the saved one. The key of one opens no other.                                                                              |
| Somebody on the network         | The same, and HTTPS around it. Each connection has fresh keys, so a key found later opens no old recording.                                                                    |
| A computer that was removed     | Its connection ends, its key is deleted, and no saved TLS session is accepted.                                                                                                 |
| A bot with its own key          | The service refuses this key for every action on pairings.                                                                                                                     |
| A wrong Ducky                   | The computer starts nothing before the key of its pairing opened the connection.                                                                                               |
| Somebody who sees an old link   | It worked once, for ten minutes. Its secret is gone.                                                                                                                           |
| **Not stopped:** a valid link   | Who sees it first can pair in place of the computer. A relay that also has it can stand in the middle.                                                                         |
| **Not stopped:** your own Ducky | On a computer of the kind `run`, it can run any program with that account. `ducky join` says so and asks for a yes in a terminal.                                              |
| **Not stopped:** a stolen file  | Both sides keep the same secret. Who reads the file of Ducky can pretend to be each computer.                                                                                  |

## The encryption

Each rule closes an attack. Do not take one out because the tests of another one still pass.

1. TLS 1.3 only, with `TLS_AES_128_GCM_SHA256`. Node accepts no other cipher with a shared key.
2. Ducky is always the TLS server, and the computer the client. With both roles on one side, a relay could send a message back to its author.
3. On the side of Ducky, use `tls.createServer` and `server.emit("connection", raw)`. `new TLSSocket(raw, { isServer: true })` hid the error of a changed message.
4. Make a new server for each connection. With one for all, a removed computer came back with its session, and nothing asked for its key.
5. On `secureConnection`, look for the pairing again. It can be gone since the key was asked for. Nothing changes in Ducky before this event.
6. On the side of the computer, accept no certificate, and check that the shared key was used. Without this, a relay with a certificate that the computer trusts was accepted.
7. `tls.connect` calls `pskCallback` before it returns, so the callback cannot use its result.
8. Any error of TLS destroys the connection.
9. Node gives the same `end` for a cut connection and for a clean one. Only the end frame of `frames.ts` means `closed`. Everything else is `lost`.
10. No compression, because the size would say something about the content.
11. The connection to the relay checks its certificate as usual, also with `NODE_TLS_REJECT_UNAUTHORIZED=0`.

## The connection for a feature

```ts
type Checked = {
  pairing: { id: string; name: string; kind: "use" | "run" };
  stream: Duplex; // bytes in order, or it is destroyed
  ended: Promise<"closed" | "lost" | "removed" | "replaced">; // never rejects
  end(): void;
};
```

- **In Ducky**, `services.relay.listen(kind, listener)` gives each connection of this kind, also those that are already there. Each kind has one listener. The kind comes from the file of Ducky, never from the other side. Without a listener, the connection stays open and nobody reads it.
- **The kind `run`** has its listener in `server/computers/joined.ts`. It keeps the newest connection of each pairing until the link of that computer takes it. See [the two ways](computers.md#the-two-ways). Nobody listens for `use` yet.
- **On the other computer**, `join(link, …)` pairs once and `stay(saved, …)` keeps a connection. After the error `unknown` of `join`, try `stay`: Ducky may have saved the pairing.
- `end()` and `stream.end()` end both directions, after what was written. An answer that has not arrived yet is lost.
- Nothing is ever sent again by itself. Who uses the stream decides what to do after `lost`.
- A reader that takes nothing for 30 seconds while much waits loses its connection, because the relay keeps at most a small part.

## Pairing

[`ducky pair`](command.md) asks for a link. Its secret is the key of one TLS connection, in which Ducky says its name and the kind, and the computer sends the key that it made. Ducky saves the pairing and ends the link in one step without a wait, so two computers cannot both use it. The door of the link stays open on the relay until the computer has its answer, because the relay ends the calls of a door that is gone.

The pairings are in `projects-relay.json` beside the database and not in it, so a restored backup never brings a removed computer back. The key in it goes to no relay. `keyFor` in `store.ts` makes one for each address, so `RELAY_ALLOW` changes with the address.

## Tests

`server/relay/dishonest.fixture.ts` is a relay that can read, change, repeat, swap, drop and hold the messages, or answer itself, in front of a real one. Use it in place of a false TLS. After a change in the encryption, take out rules 4 and 5 together, then 6, then 9. Each time, a test has to fail.

`npx tsx scripts/measure-relay.ts` says how much time the relay and the encryption add.

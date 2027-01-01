import { program } from "./program.ts";

// The command as in a terminal of the owner, because a test can run inside a bot.
await program(async () => ({ agents: [], unclear: false }));

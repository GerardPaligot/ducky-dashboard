import { run } from "./commands.ts";
import { Failed, openService } from "./service.ts";

try {
  const text = await run(process.argv.slice(2), () => openService(process.env));
  process.stdout.write(text + "\n");
} catch (error) {
  const isKnown = error instanceof Failed;
  process.stderr.write(
    (isKnown ? error.message : "The command failed. Try again.") + "\n",
  );
  process.exitCode = isKnown ? error.code : 1;
}

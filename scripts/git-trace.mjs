// `test.mjs` loads this in the process of each test file, which gets its own trace.
import { join, relative } from "node:path";

if (process.env.NODE_TEST_CONTEXT)
  process.env.GIT_TRACE2 = join(
    process.env.DUCKY_GIT_TRACES,
    relative(process.cwd(), process.argv[1]).replaceAll("/", "__"),
  );

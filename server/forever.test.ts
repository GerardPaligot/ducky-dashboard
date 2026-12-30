import "../testing/setup.ts";
import { proveKinds } from "./forever-prove.fixture.ts";
import { alone } from "./forever-tables.fixture.ts";

// No workflow without a final check can wait or repeat forever in silence.
proveKinds(alone);

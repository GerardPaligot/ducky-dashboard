import "../testing/setup.ts";
import { proveKinds } from "./forever-prove.fixture.ts";
import { everything } from "./forever-tables.fixture.ts";

// No workflow with every step can wait or repeat forever in silence.
proveKinds(everything);

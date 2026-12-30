import "../testing/setup.ts";
import { proveKinds } from "./forever-prove.fixture.ts";
import { alone } from "./forever-tables.fixture.ts";

// No workflow without a reviewer or with conflicts can wait or repeat forever in silence.
proveKinds(alone);

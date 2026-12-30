import "../testing/setup.ts";
import { proveKinds } from "./forever-prove.fixture.ts";
import { reviewed } from "./forever-tables.fixture.ts";

// No workflow with reviewers can wait or repeat forever in silence.
proveKinds(reviewed);

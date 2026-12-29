import { services } from "./index.ts";
import { sample } from "./sample/index.ts";

// The one line that adds the sample to the list. Import this file just after `testing/setup.ts`,
// because the rest of Ducky reads the list when it loads.
services.push(sample);

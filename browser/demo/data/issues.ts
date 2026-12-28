import { type Issue } from "../../../shared/schema/issues.ts";

export const app = "com.example.browser";

export const issues: Issue[] = [
  "WebView.onTouchEvent",
  "TabRepository.restoreTabs",
  "AutofillService.onFillRequest",
  "SettingsActivity.onCreate",
].map((title, i) => ({
  ...{ app, title },
  id: String(i),
  kind: i % 2 ? "anr" : "crash",
  users: i < 2 ? "10-99" : "1-9",
  events: i === 0 ? "100+" : "10-99",
  version: "5.234.0",
  details:
    i % 2
      ? "Input dispatch timed out while waiting for the main thread."
      : "IllegalStateException while accessing a detached view.",
}));

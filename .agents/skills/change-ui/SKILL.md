---
name: change-ui
description: Add or change a Ducky page, panel, form, style or demo data in browser/.
---

# Change the page

1. Find the file: `pages/` for a sidebar entry or a tab of a project, `panels/` for dialog content, `components/` for shared pieces, `shared/state/work.ts` for rules such as what needs attention, `shared/state/stage.ts` and [its parts](../../docs/architecture.md#the-parts-of-the-long-features) for what [the screen of a task](../../docs/flows/task-screen.md) says. `App.tsx` holds only the layout, the navigation and the open dialog.
2. For a new page, export a `View` from its file and add it to `pages/index.ts`. A new tab of a project exports a component instead: add its name to `projectTabs` in `shared/page-address.ts`, then its button and its content in `pages/ProjectDetail.tsx`. For a new dialog, export a `Popup` and add one line to `panels/index.ts`. Open it with `show` from `useDucky`. For a new action, add a kind in `lib/click-kinds.ts` and its words in `lib/click-words.ts`, then call `act` from `useClick` and close the dialog when it returns `true`. [Clicks](../../docs/flows/clicks.md) says the rest. Only a dialog that stays open owns its request, with `holding` and `useGone`.
3. Read data with `read` in `lib/connection.ts`, and the name of the call in `shared/page-calls.ts`. Never write an address of the service. Its `send` is only for a dialog that stays open, or a request that is not an action of the owner. Never call `fetch`.
4. Support demo mode. The page must work at `/?demo` with no request to `/api/`. Answer each new name in `demo/routes/<feature>.ts`, with sample data from `demo/data/`. Do not choose between demo and live data in a page or a dialog.
5. Handle these states: loading, empty, a failed source (`errors` in the snapshot), a stale snapshot, and another device (`remote` in `lib/connection.ts`), where links that need the Mac are hidden.
6. Style with the variables in `styles/theme.css` and the existing classes (`panel`, `row`, `secondary`, `primary`, `muted`, `warning`). A new class goes in `styles/<topic>.css`. Check dark and light themes. Use `@base-ui/react` for dialogs and `lucide-react` for icons. Put an explanation behind `Explain` (`components/Explain.tsx`), with its text of at most 40 words and its guide chapter in `lib/explanations.ts`, not in a paragraph on the page. A sentence that says what Ducky does, allows or changes goes in `shared/state/<topic>-words.ts`, where the command can use it. One about a button or a place stays in the component.
7. Add or extend `proofs/<topic>.mjs` for the new behaviour, then follow the `verify-ducky` skill.

Keep a form mounted while polling fails, because it holds the launch ID that prevents a second launch.

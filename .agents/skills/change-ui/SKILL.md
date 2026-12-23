---
name: change-ui
description: Add or change a Ducky page, panel, form, style or demo data in browser/.
---

# Change the page

1. Find the file: `pages/` for a sidebar entry, `panels/` for dialog content, `components/` for shared pieces, `lib/work.ts` for rules such as what needs attention. `App.tsx` owns routing, polling, mutations and the open dialog.
2. For a new page, add its name to `pages` in `lib/navigation.ts`, its icon in `components/Sidebar.tsx`, and its count and rendering in `App.tsx`.
3. Support demo mode. The page must work at `/?demo` with no request to `/api/`. Add sample data to `lib/demo.ts`, and simulate each new action there.
4. Handle these states: loading, empty, a failed source (`errors` in the snapshot), a stale snapshot, and another device (`remote` in `lib/connection.ts`), where links that need the Mac are hidden.
5. Style with the variables at the top of `styles.css` and the existing classes (`panel`, `row`, `secondary`, `primary`, `muted`, `warning`). Check dark and light themes. Use `@base-ui/react` for dialogs and `lucide-react` for icons.
6. Extend `proofs/demo.mjs` for the new behaviour, then follow the `verify-ducky` skill.

Keep a form mounted while polling fails, because it holds the launch ID that prevents a second launch.

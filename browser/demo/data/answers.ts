// What the agents of the demo last wrote. The others wrote nothing yet.
export const answers: Record<string, string | undefined> = {
  "demo-0":
    "The focus returns after a restore. I am running the tests of the tab screen now.",
  "demo-3": "The controls are ported. Three files are not pushed yet.",
  "demo-4": "The shortcut is in the menu of the **Downloads** screen.",
  "demo-5": "Should the gesture also close a pinned tab?",
  "demo-downloads-b":
    "The shortcut appears when you hold the icon of the app. I added one test.",
  "demo-review": `## Result

The change restores the focus, but **one case still fails**. Fix it before you merge.

| Case | Before | After |
| --- | --- | --- |
| Reopen one tab | No focus | Focus on the page |
| Reopen after a rotation | No focus | Focus on the page |
| Reopen while a dialog is open | Focus on the dialog | **Focus on the page** |

## What to fix

1. \`TabRestorer.restore\` asks for the focus even when a dialog is open.
   - The keyboard then closes.
   - A screen reader leaves the dialog.
2. The test uses a fake view, so it cannot see this case.

A check before the request is enough:

\`\`\`kotlin
webView.post {
    if (webView.isAttachedToWindow && !dialogs.isOpen) webView.requestFocus()
}
\`\`\`

## What I checked

- [x] The tests of the tab screen pass.
- [x] A restore after a rotation keeps the scroll position.
- [ ] I did not try a tablet.

> The page keeps its <input autofocus> after a restore.

The rules are in the [guide to focus](https://developer.android.com/develop/ui/views/touch-and-input/keyboard-input).
`,
  // The parts that the prompt of a review of the security asks for.
  "demo-guardian": `## Findings

1. **fix(security): Medium.** Any app on the phone can read a private file of this one. \`DownloadsActivity\` is now open to other apps. It takes the \`path\` that they send, and gives them a link to this file. Put the ID of the download in the shortcut, and look for its file in the list of downloads.
2. **fix(security): Low.** Anyone who gets a report of a problem can read the names of the downloaded files, because \`openFromShortcut\` writes them in the log. Write the ID instead.

## An older problem

**High.** The default branch already has it, so I did not post it. A site can write a file outside of the downloads folder. \`DownloadNames.of\` keeps \`../\` in the name that the site sends. Keep only the last part of the name.

## What I checked

- [x] Who can open the new screen, and with which data.
- [x] The file names, the log and the rights of the app.
- [x] The dependencies and the rights of the CI. They did not change.
- [ ] I could not check the versions before Android 10.

Older problems: some
`,
  // The parts that the prompt of a review of the interface asks for.
  "demo-designer": `## Findings

1. **fix(downloads): use the icon of the other shortcuts.** On the **Downloads** screen, the new entry of the menu has a plus. The same action on the **Bookmarks** screen has \`ic_shortcut_24\`, and a plus there means a new folder. Use \`ic_shortcut_24\`.
2. **fix(downloads): confirm like the other screens.** On the **Downloads** screen, a toast says that the shortcut was added. The **Bookmarks** screen says it in a snackbar with **Undo**. Use the same snackbar.

## The design

- I compared the change with “Downloads menu” in Figma, which the task names.
- The task also names “Downloads on a tablet”. I could not open it, because my account has no access to that file. On a tablet, I compared with the app only.
- **For you to choose:** “Downloads menu” puts the new entry first. The app puts it last on **Bookmarks** and **History**. The change follows the design, so this is not a finding.

## What I saw

| Screen | Sizes | Themes |
| --- | --- | --- |
| Downloads, with files and empty | Phone and tablet | Light and dark |
| The menu of Downloads | Phone and tablet | Light and dark |

I compared them with the same screens of the base branch, and with **Bookmarks** and **History**.

## What I did not see

- The message when the launcher refuses a shortcut. The launcher of the emulator always accepts.
`,
};

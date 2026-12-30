# A click

The page shows an action at the click and takes it back if it fails. A new action does it this way. The principles (`useCompass.ts`), the tests on known bugs (`useBugTests.ts`), **Keep** and the end of a removal (`worktrees.ts`), and the [dialogs that stay open](#the-dialogs-that-stay-open) still send their own request. Do not copy them. The guide says [what the owner sees](../../../docs/guide.md#what-a-click-shows).

- `browser/lib/clicks.ts` is the store. It knows no React and no window, so its tests give it another world. `lay` puts the clicks over an answer, and nothing writes them into the kept data.
- `browser/lib/click-kinds.ts` has one line for each action: its address, what it changes, and what confirms it.
- `browser/lib/click-words.ts` has every word.
- `browser/lib/clicking.ts` is the store of this page, with the hooks and the keys of each work (`onPull`, `onRun`).
- `browser/lib/forms.ts` keeps what the owner chose and wrote until the action is confirmed (`useKept`). A text also survives a reload, only in its tab.
- `browser/components/ClickNotes.tsx` shows and says how it ended.

## The phases

1. `doing`: the request runs. A second click on the same work does nothing, also in another tab: `navigator.locks` holds the first key of `on`, and a `BroadcastChannel` tells the others.
2. `done`: Ducky confirmed it. The click stays until an answer that Ducky built after the action. `isAfter` compares `refresh` with the header `X-Ducky-Changed: <run> <time>`, which `server/server.ts` adds to each change, also to a refusal. A new run counts only when it is not `checking`.
3. `failed`: Ducky refused it, with a status below 500. The real state is there again, with the reason.
4. `checking`: no answer in 2 minutes, a lost connection, a status of 500 or more, or a start that is not `started`. One that opened a terminal (`isStarted`) is `done`, because nothing else will confirm it. The page never sends it again. It reads the state, and so does each other tab, whose buttons stay off until then.
5. `unsure`: that state did not prove it (`happened`). A retry has the same request ID.

A 200 is not always a confirmation. If the answer has the launch, `doubt` reads it (`startDoubt`). If it does not, the word of `done` claims no more than Ducky knows: **The agent starts**, or **Goes out soon** for a message that Ducky only noted.

## Rules

- A kind with `isChoice` is a setting. Its value changes at once, it is never off, and those with the same `scope` go one after the other.
- A kind with `own` has its data in another query. The click stays until `own` read it again.
- `off` names other works whose buttons wait, such as the next pull request of a stack.
- **Try again** only opens the form (`again`). `renew` of its `Popup` gives it the newest item. An action without a form gives `place`, the work that has its button, for a list or a notice.
- A refusal that waits for a text [from outside](outside.md) has its task in `confirm`. Its button is then **Read and confirm**. A form that starts an agent opens again with the text in its place (`useReading`), and anything else opens the dialog of the text. The confirmation ends each of these refusals (`confirmed`).
- A button that a click keeps off is an `ActButton` with `off`, and `Reason` below says why.
- Clicks and texts stay in the browser. The other tabs do not get `again`, `form` or the reason.

## The dialogs that stay open

They have something left to show after the click:

- A task, a design, an agent and a pull request: the work itself, with its new state.
- The proposals: the next proposal.
- The worktrees: each step of a removal, and its result.
- Add project and Services: what Ducky found.
- Bots and My team: a question about the other projects.
- A text from outside: the owner must read it, and it can change meanwhile.
- A missing tool: the result of the check, and what waits for it.
- An update: its progress.

Those with a request of their own use `holding` and `useGone`.

## Tests

`clicks.test.ts` gives the answers in each order. `proofs/clicks.mjs` has two tabs, a reload and a lost answer.

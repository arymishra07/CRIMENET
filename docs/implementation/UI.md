# Redesign of the first screens

Status: PASS

- Asked for by the owner: Home, the page of a case and its evidence list first. Only the web app changes: no route, no answer
  of the server and no right is touched.
- Rule used: `docs/fix/DESIGN.md`. The old screens broke it in several places. Nothing new was invented beside it.

## What was wrong, and what it is now

| Screen | Before | Now |
|---|---|---|
| Home | A coloured band, four tiles with big numbers in four colours, and tiles that repeated the side menu | "Waiting for you" comes first: what failed, then what a person has to check, then what runs by itself. Each line says why, and leads to the place. Below it the officer's cases as ruled rows, like the register of a station |
| Page of a case | The number of the case and badges. What was waiting could be found only by opening each tab | The heading says number, state, offence and station. One line below it says what waits in this case and opens the right tab. Tabs show how much is behind them |
| Case at a glance | Six tiles with coloured stripes. The colours meant nothing | Plain figures. A dot has the colour the same thing has on the link chart, and a figure that is no mark there has none |
| Evidence list | A filter that could show "clear filters" but had no way to set one. Boxes to tick that did nothing | All, need a check, failed or held back, being read: each with its number, and only those that hold something. The upload button stands in the same line. The boxes are gone |
| Marks of a state | "Nothing to do" was marigold, the colour that means "a person must look" | Marigold is left for that alone |

**The thread.** A line runs through the list on Home, with a mark for each thing on it. The marks are the strokes of the link chart: full is
recorded, dashed marigold is something a person has to look at.

## Found while doing it

- Two links looked like buttons and were announced as buttons to a screen reader. They are links now.
- The day in the evidence list was the day of the reader's computer. It is the day in India now.
- The line of a case said "2 files are being read" of two files that waited for their virus scan. A file that waits can wait for
  ever where no scanner answers, so the line now tells "wait to be read" from "being read". Seen on the running screen, not in a test.
- A fingerprint badge is a block and stood inside a paragraph in the custody panel, which a browser has to repair by itself.

## Files

- New: `components/sentinel/core/thread.tsx`, `features/dashboard/components/waiting.tsx` and `words.ts`, `features/cases/components/case-heading.tsx`
  and `case-standing.tsx`.
- Changed: `home-screen.tsx`, the pages of Home and of a case, `case-workspace-tabs.tsx`, `case-snapshot.tsx`, `case-header.tsx`, `states.tsx`,
  `evidence-tab.tsx`, `vault-orchestrator.tsx`, `vault-list.tsx`, `vault-grid.tsx`, `status-pill.tsx`.

## Checks

| Check | Result |
|---|---|
| Client tests | 704 pass in 97 files |
| Types, lint | clean; the 4 older warnings |
| `next build` | pass |
| Server | not touched by this change |
| In a browser, on the review demo with real services | Home as inspector and as supervisor, the page of a case, its evidence list, at 1440 and at 390 points wide, before and after |

**After merging, isolated gate:** The redesign was put on top of the pushed code, and the client was checked there again: types, lint, file size and all client tests, see the table. The server did not change and was not run again.

## Not tested

- The other screens were not redesigned and not looked at again.
- Dark mode and the high-contrast mode in a browser. A screen reader. A real phone.
- Home with something waiting for the officer: the sample case of the demo has nothing waiting on Home, so that list was seen in tests only.

Decision: D-128.

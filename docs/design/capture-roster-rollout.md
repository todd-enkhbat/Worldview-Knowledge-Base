# Today capture and People roster

This prototype covers the first implementation brief in the Worldview production design plan. The release decision is pending a visual comparison on a disposable workspace.

## What to verify

| Entry point | Expected result |
| --- | --- |
| Today with a half-written thought | Invoking local capture focuses the existing editor and preserves its selection. A separate saved panel draft appears under **Resume panel draft**. |
| A filtered People group | Open capture with the keyboard, then press Escape. The group, search and scroll position survive, and focus returns to the invoking control. |
| A thought whose Writing document failed to save | Reopen the workspace and retry **Open full editor**. There should be one captured thought and one linked document. The other draft retains its original text. |
| A populated roster | The open record, keyboard focus and checked rows have distinct indicators. Selecting a row keeps keyboard focus on its checkbox. |
| A search with no results or a failed request | Clear the search or retry the request in place. While results are loading, bulk controls cannot act on the previous results. |

## Evidence

The seven targeted Vitest files passed, including 89 checks across navigation, capture, persistence, Writing and the roster. The failure test interrupts the Writing store after the thought is saved, preserves two different draft strings, remounts, and retries. TypeScript, ESLint and the production build passed. A separate compatibility check read the upgraded fixture with the previous revision’s workspace validator and recovered both draft strings exactly.

The full repository test run also reported failures in HTTP integration and separate CRM tests. It was stopped after repeated local server timeouts. The targeted result above applies to this prototype.

The visual runner seeds 48 synthetic contacts, two group densities, two saved views, two separate drafts and a customized Writing document. To generate a baseline, supply the previous build’s dist folder. To generate the candidate, build this checkout and run the same runner with the default dist folder.

```sh
node scripts/design/review.mjs /path/to/previous/dist
npm run build
node scripts/design/review.mjs
```

Each completed run writes an evidence folder under `data/design-review/`. Compare Today and People at 1280, 1440, 1024, 390 and 320 CSS pixels in both themes. Inspect `geometry.json` for focus, overflow, title metrics and the first visible roster row. Replay keyboard capture with `capture-review.html`. Check the custom writing page, sidebar, table views and both group densities after reopening them.

This session verified fixture creation. The environment denied the temporary local server required to render the screens. Screenshots, measured geometry and keyboard playback still need review before the rollout proceeds.

## Spacing and Reader follow-up

The next pass aligned the People heading, toolbar and table edge, kept horizontal scrolling inside the table, and gave the Today capture actions a shared baseline. Dia rendered sample records using the production CSS at 320, 390, 1024 and 1280 CSS pixels. In both themes the People heading, toolbar and table shared the same leading edge, and the outer page had zero horizontal overflow. The two Today actions measured 36 px high with a desktop pointer in the light theme at all four widths. These measurements used static snapshots of the mounted React components. The disposable service test for keyboard playback and persistence still requires a local loopback listener.

Reader 0.11.8 and Worldview 0.1.2 add source-bound person enrichment. The paired Reader test covers a general professional headline with a separate employer badge, preserving a saved title, reusing the existing company and enriching twice. The focused run passed 134 tests across 12 files. The released ZIP was extracted and its app signature, bundled Reader and enrichment modules were checked against this build.

## Rollback

1. Close the candidate and reopen the previous build with the same workspace. The workspace format remains version 1. Both builds read Today text from `draft` and panel text from `quickCaptureDraft`.
2. If Writing failed after a thought was saved, open the existing thought from Library. The previous build can read that thought but does not use the new retry receipt.
3. On the disposable fixture, compare the text in both editors, the saved record count, group appearance, saved views and custom Writing settings against the baseline. Keep the previous distribution available until these checks pass.

## School review and upgrade rehearsal

A headline such as “Researcher | Columbia SEAS” appears as a suggested school beside the education already saved. The person inspector and Reader let the user inspect the headline, open its source, confirm the school or dismiss it. Confirmation preserves existing degrees and dates. A dismissal belongs to that person and follows the school across recognized aliases. A subsequent explicit Education entry can still be saved. Reader also identifies education captured from the profile introduction, Education section or Highlights.

The upgrade fixture uses the installed 0.1.2 runtime to write a SQLite workspace, two drafts, a customized document and an original attachment. The candidate opens those files, adds a contact and dismisses a school clue. The previous runtime reopens the result. Fresh workspaces in both versions then restore the before and after archives. The rehearsal compares the complete portable snapshot and attachment bytes after closing and reopening every restored workspace. All four archive combinations passed.

The commands below take paths to existing bundles. The rehearsal creates its own temporary workspace. The Reader comparison uses the styles, editor and service responses from each bundle with synthetic records. Its in-memory test exercises the controls. Browser pixel measurements require opening the generated comparison.

```sh
node scripts/design/package-contents.mjs "$candidate"
node scripts/design/restore-rehearsal.mjs /Applications/Worldview.app "$candidate"
node scripts/design/reader-review.mjs /Applications/Worldview.app "$candidate"
node scripts/design/review.mjs /Applications/Worldview.app
node scripts/design/review.mjs "$candidate"
```

The full-window capture runner now uses the selected bundle’s own service, Node binary, SQLite implementation and dist assets. It still requires a loopback listener. The installed 0.1.2 and checkout produced the same synthetic fixture hash.

The comparison tool accepts two completed evidence directories, checks that the fixture, frame labels, viewports and device scale match, and produces a side-by-side report. Pixel changes and page overflow are recorded separately. Missing required frames fail the comparison.

```sh
node scripts/design/compare.mjs "$baselineRun" "$candidateRun"
```

The signed review ZIP contains desktop 0.1.3 and Reader 0.11.9. A fresh extraction passed strict macOS verification, the four restore combinations and the file comparison against the packaged web inputs and checkout. A separate clean web build produced identical runtime assets. The source maps differed between output paths. Copying the signed .app into the project’s synced folder introduced a FinderInfo attribute and failed strict verification. The packaging script now verifies a freshly extracted ZIP and records the loose copy’s signature result separately. The actual startup and installed Dia journeys are still pending.

## Packaged workflow rehearsal

The November 28 review used a fresh extraction of the signed 0.1.3 review ZIP. Strict macOS signature verification passed. Run the seven suites against an extracted bundle with the following command.

```sh
node scripts/design/package-workflows.mjs "/path/to/Worldview.app"
```

The runner copies the packaged application source into a temporary directory, mounts its React components in jsdom and runs the checks with the bundled Node binary. The company merge uses the packaged CRM service and a fresh SQLite file. The capture and Writing checks use isolated fixture stores. All 126 checks passed in both the package rehearsal and the checkout.

A fresh production build produced the same 378 web file paths as the extracted ZIP. Every file loaded by the app matched byte for byte. Ninety-two source maps differed. The existing checkout's `dist` also contains 243 extra files outside the archive, so a strict directory comparison against that folder fails. All 656 frontend source files, 85 server files and 30 Reader files in the archive matched the checkout.

| Workflow | Observed result |
| --- | --- |
| Today and Quick capture | Two different legacy drafts survived an interrupted handoff. Repeating the shortcut kept the caret or text selection in Today. When a save was delayed, appending a line and replacing the entire draft both preserved the newer text. |
| Company merge | Selecting the survivor and clicking the confirmation twice sent one merge and created one undoable history entry. The linked contact and note moved to the survivor. Undo restored both domains and both links, including after SQLite was closed and reopened. |
| Writing export and passage return | The document tools produced a ZIP. Its editable JSON preserved the saved appearance and rich text. The HTML carried the chosen colors, monospace font category, 20 px size, 1.65 line height and 680 px width. The Markdown retained the Cyrillic text. Following the topic's backlink selected the marked second occurrence of an identical phrase. |

The native review server still reports `listen EPERM` on the loopback address. Baseline and candidate screenshots, native focus, installed Dia integration and print/PDF typography remain open.

## November 29 candidate

The fresh 0.1.3 review ZIP with Reader 0.11.9 passed strict ad-hoc signature verification after extraction. All 1,149 compared files matched the packaging inputs. Seven packaged workflow suites passed 127 checks. Installed 0.1.2 and the candidate completed the disposable in-place upgrade and rollback and all four archive restore/reopen combinations. The Reader comparison exercised synthetic records in jsdom. Native startup stopped at the loopback bind with EPERM. Installed Dia capture, VoiceOver, native focus, 320 px and 200% text signoff remain open.

# Today capture and People roster

The final design review covered all 16 workspace destinations and Explore, with additional native Mac and Dia checks against a disposable workspace. The [final design review](#final-design-review) records the current candidate. Earlier sections retain the history of the capture, roster and accessibility work.

## What to verify

| Entry point | Expected result |
| --- | --- |
| Today with a half-written thought | Invoking local capture focuses the existing editor and preserves its selection. A separate saved panel draft appears under **Resume panel draft**. |
| A filtered People group | Open capture with the keyboard, then press Escape. The group, search and scroll position survive, and focus returns to the invoking control. |
| A thought whose Writing document failed to save | Reopen the workspace and retry **Open full editor**. There should be one captured thought and one linked document. The other draft retains its original text. |
| A populated roster | The open record, keyboard focus and checked rows have distinct indicators. Selecting a row keeps keyboard focus on its checkbox. |
| A search with no results or a failed request | Clear the search or retry the request in place. While results are loading, bulk controls cannot act on the previous results. |

## Initial prototype evidence

The seven targeted Vitest files passed, including 89 checks across navigation, capture, persistence, Writing and the roster. The failure test interrupts the Writing store after the thought is saved, preserves two different draft strings, remounts, and retries. TypeScript, ESLint and the production build passed. A separate compatibility check read the upgraded fixture with the previous revision’s workspace validator and recovered both draft strings exactly.

The full repository test run also reported failures in HTTP integration and separate CRM tests. It was stopped after repeated local server timeouts. The targeted result above applies to this prototype.

The visual runner seeds 48 synthetic contacts, two group densities, two saved views, two separate drafts and a customized Writing document. To generate a baseline, supply the previous build’s dist folder. To generate the candidate, build this checkout and run the same runner with the default dist folder.

```sh
node scripts/design/review.mjs /path/to/previous/dist
npm run build
node scripts/design/review.mjs
```

Each completed run writes an evidence folder under `data/design-review/`. Compare Today and People at 1280, 1440, 1024, 390 and 320 CSS pixels in both themes. Inspect `geometry.json` for focus, overflow, title metrics and the first visible roster row. Replay keyboard capture with `capture-review.html`. Check the custom writing page, sidebar, table views and both group densities after reopening them.

The initial session verified fixture creation. Its environment denied the temporary local server required to render the screens. Screenshots, measured geometry and keyboard playback still need review before the rollout proceeds.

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

The signed review ZIP contains desktop 0.1.3 and Reader 0.11.9. A fresh extraction passed strict macOS verification, the four restore combinations and the file comparison against the packaged web inputs and checkout. A separate clean web build produced identical runtime assets. The source maps differed between output paths. Copying the signed .app into the project’s synced folder introduced a FinderInfo attribute and failed strict verification. The packaging script now verifies a freshly extracted ZIP and records the loose copy’s signature result separately. Startup and installed Dia checks were pending at that stage.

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

That earlier run reported `listen EPERM` on the loopback address. The Mac rehearsal below supersedes its desktop results.

## Mac release rehearsal

On November 28, 2026, the Mac ran installed Worldview 0.1.2 and a freshly extracted arm64 candidate containing desktop 0.1.3 and Reader 0.11.9. The source checkout began at `60fdf54`. Each release used its own SQLite fixture and Electron profile. The 48-contact comparison used the same fixture fingerprint in both runs. The [retained evidence](../evaluations/production-roadmap-rehearsal-2026-11-28.json) includes the archive checksum, the 23 affected files, measured geometry, focus targets and VoiceOver captions.

| Check | What happened |
| --- | --- |
| Partial attachment failure | In the running desktop app, the second of three original uploads failed. The panel named the file and its destination. Reloading and reopening capture preserved the error. Two consecutive retry clicks produced one further original upload. Reading SQLite through the app service returned one thought with three distinct original IDs, names and exact byte strings. A separate regression test also lost the response after a successful record write. |
| Stale company merge | Changing a domain through a second CRM request left the first dialog open on confirmation. The dialog focused its explanation, showed the revised domain and retained the chosen survivor. The second confirmation completed the merge. Undo restored both companies and the same pair could immediately be reviewed again. The archived-company test disabled confirmation, and the edited-company test reloaded the linked people count from one to two. |
| Native keyboard | Ctrl+Shift+N opened the thought field from Ari Example in both group densities. Escape returned to the same row. Return from the desktop toolbar and from the 320 px drawer opened the same field. Escape restored the respective button. Dismissing the reopened drawer returned to Open navigation. The skip link focused the visible main element. The separate system-wide floating shortcut reported that its binding was in use. Its cross-application focus return remains open. |
| VoiceOver | With macOS VoiceOver enabled, its caption window identified “Your thought” in the “Quick capture” region, then “Attach files, button” on Tab. Escape announced “Ari Example, button” in the people records table. VoiceOver returned to its original off setting. |
| Text resizing | On Today, People, Quick capture and the company comparison, the renderer doubled each computed text size while keeping the viewport fixed at 320 or 1280 CSS px. The first pass exposed clipping in Open full editor and the merge footer. In the rebuilt app the measured controls contained their text, outer overflow was zero, and scrolling the narrow dialog brought both Cancel and Merge 2 companies fully into view with working hit targets. |
| Touch and motion | At 320 px with Chromium coarse-pointer emulation, edge taps opened capture and closed it. The opener measured 97 × 44 px and the close control measured 30 × 30 px. Under emulated reduced motion the panel computed to no animation or transform and a zero-duration transition. Physical-device touch and the OS-wide reduced-motion sweep remain open. |
| Visual comparison | Thirty pairs cover Today and People in both themes at five widths, two group densities, two saved views opened twice, custom Writing, and keyboard capture. No frame had document-level horizontal overflow. At 1440 × 900 the first row moved up 35 px with the same 996 px roster width. At 320 px the table retained its own horizontal scroll. |
| Feedback timing | On the 48-contact fixture, p95 from keydown to the second animation frame was 16.0 ms on 0.1.2 and 16.4 ms on the candidate, over 24 inputs each. Durable-save latency and the larger roster benchmarks remain open. |
| Package and rollback | The extracted ZIP passed strict ad-hoc signature verification and started offline on localhost. All 368 web files, 85 server files, 657 frontend source files and 30 Reader files matched. The seven packaged workflows passed 132 checks. Both versions reopened the upgraded fixture and restored both archives, including original bytes. |
| Dia Reader | The installed extension in Dia 1.58.2 reported Connected. The local synthetic profile and a public fictional character page both showed No profile on this page. The fresh Dia profile opened at sign-in. The existing workspace pairing was preserved. The November 29 follow-up below completed the save and destination check. |

The full default suite passed 2,207 tests in 334 files, with zero failures and 16 conditional skips. Twelve skips required optional splat inputs. The others covered live voice inference, native transcription, a knowledge benchmark and the installed Whisper asset. The affected-suite run enabled the pinned speech model and passed all 188 tests across the 23 previously blocked files. Typecheck, lint and the production web build passed.

The local review archive is `data/desktop/rehearsal/Worldview-mac-arm64.zip` with SHA-256 `942cac36be9da7f16cd33ee51cf8da954ab33fcbbb621496b9a32509b91367ad`. The archive is ad-hoc signed for review. The loose synced .app acquired FinderInfo and failed strict signature verification. Distribution notarization remains open.

### Repeating the failure cases

1. In a disposable workspace, open Quick capture from a contact row. Add three distinguishable files and a thought. Interrupt the middle original upload once, allow the other two to finish and reload the window. Reopen capture and activate Retry attachment twice. Inspect the original thought, the number of records, the three attachment IDs and the contents of each original.
2. Select two synthetic companies with different domains. Open the comparison and choose the survivor. From another client on the same disposable workspace, edit the other domain. Confirm once and check the focused explanation, domains and link counts. Confirm again, undo and open the same pair again. Repeat with the second company archived during review and check that confirmation is disabled.
3. At 320 CSS px, open navigation from People and invoke Capture a thought. Escape should restore that drawer button. A second Escape should restore Open navigation. At 200% text, scroll the merge review to its footer and activate Cancel. Check the actual spoken names with VoiceOver turned on.

The 315-ticket [roadmap ledger](production-roadmap-status.md) distinguishes measured results, package observations and partially exercised checks. The local side-by-side report is `data/design-review/comparison-HHky8V/index.html`. Screenshots and raw measurements share the `data/design-review` directory. The tracked JSON retains the results for reviewers using another clone.

### Signed-in Dia follow-up, November 29

A separately loaded copy of Reader 0.11.9 from the reviewed ZIP received its own extension ID. Only its manifest display labels were changed so the two Readers could be distinguished in Dia. The temporary copy initially showed **Not connected**. The disposable Worldview service approved its connection request.

The local Ari fixture produced a preview, but the service rejected its localhost source URL and the Reader queued the request. A later public profile save queued behind it. Removing and reinstalling the temporary copy cleared its queue. The fixture revoked the first credential and approved the clean copy. In the public profile tab, the temporary Reader identified **Lil Miquela** and the destination **All contacts**. Activating **Save contact** produced **Lil Miquela saved in Worldview** and an **Open contact** link. The [source profile](https://www.famousbirthdays.com/people/lil-miquela.html) describes a computer-generated character.

The disposable SQLite workspace contained zero contacts named Lil Miquela before the action. A fresh read-only connection afterward found one, with ID `5cc03dcf-290c-4907-bd83-39b02c371e6d`, a profile-capture source reference matching the public URL, and a retained original asset ID. After removal, Dia listed only the original Worldview Reader, which still showed **Connected**. The fixture reported zero active credentials for the temporary extension. Its unpacked folder was removed. The verified contact remains in the disposable fixture.

## Accessibility rehearsal

On November 29 the Mac ran the production build from the changes following `bd83b2d` in Electron 45.4.1. The contrast and interaction probes used disposable SQLite workspaces seeded with the 48-contact fixture. The pale-color check changed the compact group to `#fff2ad`. The motion check added three synthetic topics. The [measurements](../evaluations/production-accessibility-2026-11-29.json) retain the sampled color pairs, touch target sizes, focus outcomes, camera states and package identity.

| Surface | Before the fix | Verified after the fix |
| --- | --- | --- |
| Light Quick capture | Enabled Save thought text measured 1.46:1. | It measured 7.45:1 at rest and 6.68:1 on hover. Today’s light Save thought also measured 7.45:1. |
| People and group covers | The light avatar initials measured 4.41:1. The dark grid-cover caption measured 3.77:1. The idle row action glyph measured 1.69:1 in light mode. | Initials measured 11.55:1 in both themes. The grid-cover caption measured 12.06:1 in light mode and 11.65:1 in dark mode. The row action glyph reached 4.89:1 and 6.46:1 respectively. |
| Pale-yellow group | The light Capture profile label and focused search border each measured 1.08:1 against their adjacent surface. | The command and search border each reached 5.90:1 in light mode. The row checkbox keyboard ring reached 5.50:1 in light mode and 10.41:1 in dark mode against the cell immediately beside it. |
| Coarse touch at 320 × 844 | The panel close control was 30 × 30 px. Both Today composer actions were 36 px tall. | A tap 3 px from the left edge opened and closed the panel, saved its draft, opened Writing from Today and saved a second thought on Today. The panel reported “Added to your world” and cleared the draft. The close target was 44 × 44 px and both Today actions were 44 px tall. |
| Roster actions | The compact row constrained the checkbox and action targets. | Rows measured 46 px high and the checkbox target measured 45 × 45 px. An edge tap selected the row. More opened Delete contact, and tapping it archived the synthetic contact at revision 2. Group Customize also opened from an edge tap. Tab reached More, Enter and Shift+F10 each focused the menu command, and Escape returned to More. |
| Forced colors | Chromium removed the inset shadow that identified the open record. | The open record had a 3 px system Highlight border in the dark forced-colors profile. The selected row retained its native checked checkbox. Its focused label displayed a 2 px ring measuring 21:1. |
| macOS Reduce Motion | The earlier release rehearsal emulated the media query. | With the system setting enabled, Quick capture and the contact inspector entered without a transform or animation at 320 and 1280 px. Both disappeared by the first sampled exit frame and restored opener focus. Selecting a Knowledge graph topic changed the camera by the first frame and held that position across 25 frames. The Mac’s original off setting was restored. |
| Recording with animations disabled | The recorder previously had implementation evidence. | The Voice & media inbox recorded a generated Web Audio stream through MediaRecorder. Recording status and Stop and save recording remained visible, and stopping saved the original in the fixture. |

Touch evidence uses Chromium emulation. Physical-phone edge taps, photo and solid covers, the remaining control states and palettes, and native microphone and floating capture still have open checks in the ledger.

The arm64 ZIP for this earlier accessibility pass is `data/desktop/accessibility-2026-11-29/Worldview-mac-arm64.zip` with SHA-256 `a8a5358cf49e3bf18e37c8023873700336e2a5d1a4049cce0dbfa3782440f887`. Its fresh extraction passed strict ad-hoc signature verification. The loose synced app failed that check because of filesystem metadata. All 368 web files, 657 frontend source files, 85 server files and 30 Reader files matched the checkout. Installed 0.1.2 and this candidate produced 30 matching fixture frame pairs with zero document overflow. Upgrade, rollback and all four combinations of archive restore and reopen passed.

All 716 tests in the 95 related files, all 188 tests in the original 23 affected files with the pinned speech model, and all 132 packaged workflow tests passed. TypeScript, ESLint and the production build passed. The test groups overlap.

## Parallel checkout at 616637a

The fresh 0.1.3 review ZIP with Reader 0.11.9 passed strict ad-hoc signature verification after extraction. All 1,149 compared files matched the packaging inputs. Seven packaged workflow suites passed 127 checks. Installed 0.1.2 and the candidate completed the disposable in-place upgrade and rollback and all four archive restore/reopen combinations. The Reader comparison exercised synthetic records in jsdom. At that revision, native startup stopped at the loopback bind with EPERM. The final review below obtained loopback access and repeated native focus, VoiceOver, signed-in Dia, 320 px reflow and 200% text checks.


## Final design review

The 0.1.3 candidate combines the retained attachment and stale company recovery work with the separately verified Mac accessibility changes. Reviewers used installed 0.1.2 and disposable SQLite workspaces. The [acceptance ledger](production-roadmap-status.md) retains all 315 original checks. The [portable evidence](../evaluations/production-design-cleanup-2026-11-29.json) includes the actions, counts, measured geometry and actual VoiceOver captions.

| Workflow | Final observation |
| --- | --- |
| Today and capture | One visible local composer recovered the Today draft and its selection. The panel kept its separate draft. Continue moved from y=584.5 to y=400.0 at 1280 × 800. Dragging off the pressed Save thought button made zero writes. |
| People | The group sidebar has its own remembered width and visibility. The title, search and table shared a leading edge at three desktop widths. Selection left the clicked row at the same y-coordinate. An empty profile offered Add school, focused the right field, saved the school and closed back to the invoking name. |
| Writing and Library | A Library card opened the custom notebook and Back returned to the file list. The notebook retained its paper settings, accepted mixed-script edits and printed with the title and Cyrillic body. At 320 px with doubled text, the Library title had 220 px to itself above its file actions. |
| Research and study | Bookshelf, Search, Quotes, Topics, Graph, Knowledge pages, Review, Sources, Vocabulary, Applications and Explore ran their listed journeys. Maps changed projection, zoom and filter. A task could be edited, completed and restored. Each journey is described next to its screenshots. |
| Contact edits | Canceling an edit returns to Edit contact. Escape then returns to the exact roster row. A malformed URL retained its value, identified the corrective hint and preserved a separate unsaved display name. Eight write actions were unavailable in a second read-only window. Searching and changing panel width left the CRM database digest unchanged. |
| Archive and keyboard | Opened a person and archived the contact. Before the fix, Tab went to the top of the workspace. In the installed release, focus went straight to the next person and Tab opened that row’s actions. Archiving the last matching contact returned focus to the search field and retained the query. |
| Command search and group membership | Two same-name companies showed north.example and south.example under a building icon. A contact with the same name showed its type and job under a person icon. All three opened the correct record by keyboard. Remove from group named the membership and kept the person and the other group. |
| Large groups and writing | Switched row spacing at scroll position 977.5 px without gaps or overlap. Under 6× CPU throttling and Reduce Motion, the 1,500-contact roster acknowledged typing at 42.7 ms p95. Writing kept its unsaved and saved states beside the title while the caret remained visible at the end of 40 added lines. |
| Slow search | Within the same roster, pending results stayed visible and inert. Reversing the order of responses left only the newest result. Switching groups cleared the old results. Both density settings showed four static rows during the initial load. |
| Filing and backup | Selected a notebook with the keyboard, moved it four folders deep and reopened its original document ID. Chose the 2020 digital edition of a book beside the 1992 print edition after a reload. A failed backup stayed visible after the routine reminder was dismissed and the retry streamed a real archive. |
| Import receipts | Paused a seven-file batch before parsing. Sources reported all seven originals retained. Resuming saved seven with no failures. After a separate competing-writer interruption, a reload and Retry failed import recognized the first completed source, saved the other six and preserved all seven original byte strings. |
| Reading layout | Uploaded portrait and landscape covers alongside a book with a designed cover. All three shared a 158 × 237 px slot within rounding. The same toolbar stayed in place across a portrait and landscape page in a retained PDF and returned to page 2 after visiting extracted text. |
| PDF reading position | In the installed build, reopened two different PDFs at pages 2 and 1. Downloaded the 869-byte original from an annotated source. Following the saved landscape highlight returned to the same annotation on page 2. The regression test covers different retained versions and explicit page links. |
| Native recovery | Failing the middle of three uploads and reloading left one thought. Two retry clicks restored exactly three distinct originals with byte-for-byte contents. During company merge a second client changed a domain. The app showed the revised values, required fresh confirmation and restored both companies with Undo. |
| Native input | In the extracted app, the actual keyboard shortcut opened the capture field from compact and comfortable contact rows. VoiceOver named Your thought, Attach files and the returning Ari Example button in its records table. Floating capture also returned to the original caret in a separate native text editor. The original VoiceOver setting was restored. |
| Signed-in Dia | Reader 0.11.9 showed **Lil Miquela saved in Worldview** and **Open contact**. SQLite changed from zero to one contact with the public fictional profile’s URL and a retained original. Only the temporary review copy of Reader was paired. Its credential was revoked and the temporary extension removed. |
| Quick feedback | A saved-source scan taking 50 ms completed without painting a spinner. A 700 ms scan waited about 150 ms before showing it in both motion settings. The reduced-motion icon stayed still. The capture button and its keyboard help agreed on Save thought and Retry save in Today and the panel. |
| Native zoom and menus | Used the desktop window’s real 100% and 200% zoom in both versions. At 200%, a long contact name retained its type and the last contact’s actions were reachable by Tab. The translated row menu wrapped, kept focus and fitted inside the 640 CSS px viewport. |
| Draft after quit | Forced a disk-space error during a two-line save in the preceding 0.1.3 build, quit before retrying and restarted with the same disposable profile. Both lines returned. Retrying produced one saved thought that survived another reload. |
| Profile and menu motion | The inspector took focus at its first sampled frame and kept its text fully opaque over 24 frames. The row menu stayed in position throughout its fade and accepted pointer input. Slow competing profile and portrait requests displayed only the selected contact’s information. |
| Local Trash | Archived 36 synthetic records through the real confirmation and restored the selected record by its original ID. All 37 requests went to the local workspace. |
| Load and recovery | Six fresh entries and six warm entries per roster were timed. With 10,000 synthetic contacts, search input measured 16.7 ms at p95, warm navigation 35 ms at p95, and sampled visible windows mounted at most 29 rows. In ten trips between the 3D scene and Today, the renderer mounted one canvas for each scene and removed it every time. A separate five-minute trace recorded idle behavior. |
| Release | Strict signature verification passed for a fresh extraction of the arm64 ZIP. Package parity matched all 1,151 compared files. All 2,231 repository tests, the 188 affected checks and 135 packaged workflow checks passed. These groups overlap. Upgrade, rollback and all four writer/reader archive combinations passed. |

The [screen walkthrough](../../data/design-review/run-umEh1B/index.html) has 68 actual Electron images. It covers 17 destinations at four combinations of viewport, theme and text size. The [installed-versus-candidate comparison](../../data/design-review/comparison-eS3mDt/index.html) pairs a further 30 frames. The [printed notebook](../../data/design-review/run-umEh1B/writing.pdf) contains the fixture’s actual authored text. The local [Mac archive](../../data/desktop/Worldview-0.1.3/Worldview-mac-arm64.zip) has SHA-256 `f8ff58aee711c74b7ca33b6882012c5abef20cf6ab7c7a11499a1e895a2a8f6e`. It is ad-hoc signed. The extracted archive and the installed copy both passed strict verification. The packaged Reader and server matched the preceding verified package byte for byte. The existing installation was used as the baseline. The side-by-side copy is in the current user’s Applications folder under **Worldview Design Review**. Quit any older Worldview instance first so the review copy can take the capture shortcut.

### Action labels and destinations

| Where | Label in the app | Destination or effect |
| --- | --- | --- |
| People, Companies and Custom records | Delete contact, Delete company, Delete record | Moves the local record to CRM Trash. Each menu opened with touch at 320 px. For a large selection the confirmation names Trash and the linked content that stays saved. |
| Contact details | Remove from group | Removes this membership. The accessible label includes the group name. In the installed app, the same contact ID and its other membership remained. |
| Contact actions and CRM Trash | Archive contact, Restore | Archiving removes the contact from active views. Restore returns it to the roster with its original ID. |
| Global search and Reader receipt | Company or Contact search result, Open contact | Opens the selected local record. The search result includes the domain or role when one is saved. The installed app opened the selected IDs and the signed-in Dia receipt offered Open contact. |
| Captured profile | Read captured page, Download original capture, Open original page | The first two actions use the retained local capture. The external link uses the original page URL. |
| Writing | Move to Trash | The large-document confirmation identifies Writing Trash as the place to restore the document. |

### Reproduce the screen review

Install the checkout’s locked development dependencies, then pass the path to an extracted Worldview application. The runner creates its own local server, database and Electron profile. It prints the output directory when the review completes. The screen review includes a local dictionary entry so Vocabulary can be checked offline.

```sh
npm run build
node scripts/design/review.mjs --screens "/path/to/Worldview.app"
node scripts/design/package-contents.mjs "/path/to/Worldview.app"
node scripts/design/package-workflows.mjs "/path/to/Worldview.app"
node scripts/design/restore-rehearsal.mjs "/Applications/Worldview.app" "/path/to/Worldview.app"
```

Native attachment and company recovery, spoken capture focus and the floating window were verified on the preceding 0.1.3 package. The delivered package repeated all screen journeys, the read-only and focus regressions, storage retry and restore compatibility. The installed app exposed the invalid contact field, its entered value and its specific hint in the macOS Chromium accessibility tree. An additional spoken-field attempt lost the isolated window’s focus. Automatic approval review stopped the proposed repeat because system-wide input could reach another app.

The 200% screen samples double rendered text at a constant CSS viewport. Axe covered the wide light-theme route states. Physical-phone touch, differently scaled external displays, full VoiceOver form-state coverage and the other partial acceptance rows require their own evidence. The retained earlier accessibility run includes native Reduce Motion, coarse-pointer emulation, forced colors and composited contrast samples.

### Color and emoji restoration

The daily sidebar uses its original seven emoji labels. Today and Explore in 3D use Worldview’s original navy, teal and plum gradient. The compact composer keeps its existing draft, save and keyboard behavior. In the [updated screen walkthrough](../../data/design-review/run-47USxc/index.html), all 17 journeys passed, all 68 captures stayed within their measured bounds, and the 17 wide light-theme accessibility scans reported zero violations. The workbench and navigation suites passed 25 tests.

# Worldview design verification

## Run the isolated preview

Run `npm run build` and then `node scripts/design/preview.mjs` with the project's Node version. The script prints loopback links to the Knowledge Graph, Today and People. It creates a fresh sample workspace, disables cloud AI and discards sample edits on shutdown. Press Ctrl+C in its terminal to stop it.

The graph fixture has 484 nodes and 434 connections. It includes a writing with 56 linked passages, so the inspector can be scrolled well beyond the first screen.

## Interaction checks

1. Open the graph link. Focus the canvas, use arrow keys to rotate and press + or − to zoom. Press 0 to fit. Toggle the timeline, change its date by one day with the keyboard, and scroll down in the inspector.
2. Open an exact passage. Check the highlighted words in the editor and use **Return to graph**. Check the camera, selected writing, date, expanded timeline and scroll position. Return state belongs to the current tab and workspace.
3. Close the inspector and press / to search. Type Plato and press Enter. On a narrow window, use the handle to expand and reduce the inspector. Check the same controls with reduced motion enabled.
4. Open Today and use ⌘K or Ctrl+K. Navigate to People. Check focus, the row actions and the inspector. Open a draft, type `@Ari` and press Enter. Undo the insertion.
5. Run `npm test` for the full suite. After packaging, use `node scripts/design/package-contents.mjs /Applications/Worldview.app` with a matching build in dist. Then run `node scripts/design/package-workflows.mjs /Applications/Worldview.app`. These checks use a temporary directory and the packaged runtime.

## December 12 verification

Chrome and the Apple silicon build were exercised at 320, 390, 768, 1024, 1280, 1440 and 1920 CSS pixels. Checks covered both workspace themes, keyboard navigation, reduced motion and graph round trips. The graph keeps a midnight canvas. Native zoom reached 207% after four steps. The browser used a 720 × 450 CSS viewport at 2× density as a high-zoom layout check.

| Measurement | Observed |
| --- | --- |
| 484-node graph in packaged Worldview | About 120 drawing frames/s during a scripted drag, zero new node draws during a 650 ms idle sample |
| 484-node graph in headless Chrome | About 58 drawing frames/s during a scripted drag |
| 10,000 synthetic contacts, 45 keyboard selections in Chrome | 31 ms p95 from input to the results frame, 16.8 ms p95 from selection to the insertion frame |
| Roster fetches across those selections | 1 |

These measurements describe local tests on one Mac. The mention benchmark used a warmed roster and measured through the next animation frame, excluding the cold directory request. The graph benchmark sampled WebGL draws during a drag. Screen presentation time and sustained rates on other hardware can vary.

The installed Dia extension recognized the Columbia faculty page and its existing contact. The new-contact flow used test data. No live contact was added during verification.

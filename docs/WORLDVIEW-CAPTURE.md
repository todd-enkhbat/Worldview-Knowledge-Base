# Worldview Capture

## Try the Mac inbox

Run `npm run dev` from this checkout with Node 26 or newer. Open [Inbox](http://localhost:5173/#/inbox) in the local SQLite workspace. If another Worldview process already owns this port, quit that process before starting the new build. An already installed Mac app must be rebuilt to include this change.

1. Write a thought, paste a link, or choose audio, photos or a PDF. Add an optional project or person as context. Select **Prepare draft**.
2. Listen to the recording or inspect the picture. Compare the draft with **Original text and extraction**. Correct titles, text, summaries and comma-separated topics. Multiple pictures follow selection order.
3. Review suggested connections and their reasons. Leave uncertain matches off. Use **Match a nickname or misspelling** to look up a saved person. Select **Remember** to reuse a match in the selected project or general inbox. Select just one project when remembering a name. Use **Remembered names → Forget** to undo this preference. Conflicting names still need review.
4. **Save draft** keeps the note private to Inbox. **Approve & save** files it in Library with the checked links. New contacts and To-do items start unchecked. A date such as “next Friday” stays as written. Set a due date separately if needed.

Install local speech resources with `node scripts/setup-whisper.ts` and make ffmpeg available on the Mac. Voice transcription supports up to 30 minutes per recording. Use up to 30 files and 64 MiB combined per note. Supported media include M4A, WAV, MP3, JPEG, PNG, HEIC, WebP and PDF. The Mac photo helper uses Apple Vision and can run with Swift command-line tools. Packaged builds include the compiled helper. For best results, photograph one flat page at a time with good light. Handwriting quality varies. A failed draft can be transcribed manually or retried from its retained bytes.

## Install on a personal iPhone

Use full Xcode with an iOS SDK, an iPhone running iOS 17 or newer, a signing team with App Groups and iCloud Documents, and the same iCloud account with iCloud Drive enabled on both devices.

1. Open [WorldviewCapture.xcodeproj](../ios/WorldviewCapture.xcodeproj) in Xcode. Select your team for both **WorldviewCapture** and **WorldviewShare**. The supplied identifiers are development defaults. Register available identifiers with your team. Keep the extension bundle ID under the app's bundle ID.
2. Give both targets the same App Group (`group.com.worldview.Capture`) and iCloud Documents container (`iCloud.com.worldview.Capture`). If you need different identifiers, change both entitlements files, the two constants in [Exchange.swift](../ios/Shared/Exchange.swift) and the matching container directory in [inboxExchange.ts](../server/inboxExchange.ts). Rebuild both sides. Keep the iCloud container private.
3. Select the **WorldviewCapture** scheme and your connected phone, then run. Allow microphone and camera access when prompted. On the Mac, open **Inbox → iPhone sync → Pair iPhone**. Enter the 12-character code under the cloud button on the phone.
4. Try **Record**, **Scan**, **Write**, or **Choose photos**. In Voice Memos, Photos, Safari or Files, choose **Share → Worldview**. Use **More** in the Share Sheet to enable the extension if necessary. Add context and save.
5. Open the companion after going back online. Keep Worldview running on the Mac for processing. The Mac checks roughly every eight seconds while awake. iCloud delivery can take longer. Pull to refresh on the phone. Reopen a capture to review the newest draft. Approving offline queues a decision until the Mac confirms it. If another device saved first, reopen and check the latest copy.
6. Mac-created drafts stay local by default. Open a draft and choose **Share original and saved draft with iPhone** to send that capture explicitly.

## What syncs

The phone and extension keep originals in the shared app group. The private iCloud Documents container carries copies of the originals, context, numbered drafts with suggested matches and explanations, decisions and acknowledgements. The Mac reads the locally synced folder under `~/Library/Mobile Documents/iCloud~com~worldview~Capture/Exchange`. Confirm this folder is materialized for the signed container on the Mac. The exchange doesn't require an inbound network port. The code separates workspace folders within one iCloud account.

The Mac keeps the authoritative Library in SQLite. Filed items on iPhone show the approved snapshot. Further Library edits stay on the Mac. Disconnect stops exchange. It does not erase copies already on the phone, in iCloud, in backups, or in the other device's inbox. Existing paired uploads stay bound to the original pairing. An iCloud or app-group copy is sensitive data. Storage use grows with captured media and revisions.

Worldview ZIP and directory backups include the Mac receipt, retained media, fields, choices and preferences. Device pairing, server credentials and budget counters are device-local. After restoring to another machine, pair again for new uploads. Permanent Library source deletion removes the corresponding Mac capture and unshared original media. CRM links, separately accepted contacts and tasks, and copies on other devices have independent lifetimes.

## Optional cloud assistance

No paid API is needed for local processing. To enable **Optional cloud assistance** on the local development server, set `WORLDVIEW_CAPTURE_OPENAI_KEY` in the untracked `.env.local` and restart. Never use a VITE-prefixed variable. The packaged Mac child keeps the existing cloud-off launch policy. Use the local server for optional cloud review.

Only **Send and propose revision** requests cloud analysis. It sends saved text, context, JPEG, PNG or WebP images and eligible related note titles to OpenAI. It sends no audio or CRM directory. The model may make mistakes. Compare the output with the originals before approving. This action recomputes suggestions and preserves prior text in the draft history.

`WORLDVIEW_CAPTURE_BUDGET` defaults to 5 USD per UTC month per local workspace. Set it to zero to block requests. This is a local estimate using the configured model rates, not a provider billing guarantee. The service reserves $0.10 per bounded request and reconciles reported usage. Timeouts retain the reservation. A workspace replacement can reset local spend. Configure independent provider limits as needed.

## Verification

- Run `npm run typecheck` and `node_modules/.bin/vitest run tests/inbox`.
- On Mac, with the speech model and synthetic test fixture installed, run `node scripts/verify-capture.ts`. To generate the fixture, use `node scripts/create-voice-fixture.ts`. Add a path to a readable test PNG to exercise Vision as a second attachment. The test uses the app's Swift wire models and a temporary database.
- On a signed device, verify offline capture across relaunch, Share Sheet delivery from Voice Memos and Safari, reordered multipage scans, phone review while the Mac sleeps, conflicting saves, pairing revocation, and recovery after interrupted transfer. Compare real handwriting against the original and verify ambiguous names and dates before trusting results.

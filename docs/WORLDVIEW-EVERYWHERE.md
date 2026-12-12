# Worldview Everywhere

Use Worldview as a private inbox and searchable memory from a supported assistant or from Safari. The Mac owns the final Library and graph. An agent can suggest changes. Only the owner can approve a draft.

## Pick the shortest route

| Goal | Start here | What stays online |
| --- | --- | --- |
| Try it on this Mac | Open **Sources & activity → Agent access** in the updated app. Select **Send to Inbox**, add any readable sources and create a connection. Install the displayed configuration in your MCP client. | Worldview on the Mac |
| Use an iPhone while the Mac sleeps | Run the private relay below, pair the Mac once, then open its HTTPS address in Safari and choose **Add to Home Screen**. | Relay |
| Use @Worldview in ChatGPT | Open the private plugin paired with your Mac, or configure the [portable plugin](../everywhere/Worldview.zip) with a supported connection. | Drive queues text while the Mac sleeps. The Mac must be awake for processing and search. |

Try “@Worldview save this note about my greenhouse project and ask me about uncertain names.” Then try “@Worldview what did we decide about the greenhouse? Cite the notes.” Only the current, permitted, synced library is searched. ChatGPT or the calling agent can synthesize an answer. The phone’s **Ask** page shows matching sources and their connections.

If Worldview is already under **Plugins → Personal → Created by you**, open that entry first. Choose **Install** or **Connect** if prompted. The personal package uses the Google Drive app for its mailbox route. Before pairing, it can organize a draft in chat and label it as unsaved. For a fresh import, open **Plugins → Add ZIP file** on ChatGPT web if offered. Confirm the personal plugin appears in the composer on the intended device. Local desktop tools stay on the desktop. [Plugin availability varies across surfaces](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt). OpenAI [documents custom MCP access](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) for Business and Enterprise/Edu on the web. A personal Pro account may need the Drive route or Safari.

## Private ChatGPT inbox on Mac

Open **Worldview Everywhere** on the Mac and select **Sources & activity → Agent access → Worldview Everywhere**. If Google permission is missing, choose **Choose inbox file → Continue to Google**. Use the same Google account connected to ChatGPT and select **Worldview ChatGPT Inbox.txt**. You can skip the Library import prompt. Return to Agent access and press **Check now**.

In a chat with the paired Worldview plugin and Google Drive available, try “@Worldview save this as a draft. Check the greenhouse temperature on Friday.” For a notebook photo, add “Transcribe this page, mark unclear words, and save a draft.” This route retains the transcription. Keep the original recording or image on the phone or import it directly on the Mac. The Mac checks every 15 seconds while running and retries after connection errors. A queued message can wait for the Mac. A receipt with phase `review` means the draft reached Inbox. Only approve on the Mac when ready.

The plugin uses a single owner-only text file with an exact ID, title and checksum. Each request is a separate private Drive comment. Its reply holds the receipt or a short search result. Google stores both and can retain history. Do not share this file. Move it to Trash to suspend the handoff or disconnect Drive in Worldview. Neither the SQLite database nor a searchable copy of the library is uploaded. A specific lookup can return excerpts of permitted sources and, when enabled, matching People records. ChatGPT can read previous comments on the file. Avoid credentials and sensitive information. Review remains in the Mac app.

For a new pairing, run `node scripts/worldview-mac-inbox.ts template` and use the ChatGPT Drive connection to upload the resulting text file privately without modifying it. That connection needs to create the file to write requests. In the Mac's Google Drive connection choose the uploaded file once with the same account. Then run `node scripts/worldview-mac-inbox.ts pair FILE_ID /absolute/path/to/workspace memory people`. Omit either or both read categories for a narrower connection. Run `WORLDVIEW_DRIVE_INBOX=FILE_ID node scripts/worldview-plugin.ts` and install the private ZIP from `data/everywhere-plugin/` in the same account. Keep that archive private. Restart Worldview once. The paired configuration is restricted to one workspace and kept outside its portable backup. Remove `connections/worldview-inbox.private.json` from the workspace with the app closed to unpair. The separate relay and Sheets instructions below are optional.

## Try the relay on this Mac for free

From the checkout, use Node 26 or later and the project dependencies. This creates an isolated empty service. Keep the keys file private. Generate it once and back it up separately.

~~~sh
umask 077
mkdir -p "$HOME/.config/worldview"
node server/everywhere/main.ts keys > "$HOME/.config/worldview/relay.env.new"
mv -n "$HOME/.config/worldview/relay.env.new" "$HOME/.config/worldview/relay.env"
node --env-file="$HOME/.config/worldview/relay.env" server/everywhere/main.ts
~~~

Open [the loopback service](http://127.0.0.1:8787). Enter only the WORLDVIEW_OWNER_TOKEN value from the private file. Save a sample draft. Without pairing, it stays on this relay. To test pairing, use a disposable Mac workspace and this same origin in the next section. An existing installed desktop build must include these changes to show the new controls.

## Run it when the Mac sleeps

Use a dedicated HTTPS hostname and an always-on server. A starting point for a small library is [Lightsail’s $7 Linux bundle](https://aws.amazon.com/lightsail/pricing/). [Snapshots cost $0.05 per GB-month](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-frequently-asked-questions-faq-billing-and-account-management.html). For example, 10 GB of snapshot storage adds about $0.50 per month. Domain registration, taxes, excess transfer and larger servers can add cost. Check memory under a realistic load before relying on a 1 GB instance. The relay decrypts searchable text in memory and buffers uploads. It calls no paid AI service.

1. Build both archives with `npm run everywhere:package`. Transfer only [Worldview-Relay.zip](../everywhere/Worldview-Relay.zip) to the server. Extract under `/opt/worldview`. Use Node 26+ at `/usr/bin/node`. In the extracted directory run `npm install --omit=dev --ignore-scripts`. Keep application files read-only for the service.
2. Create `/etc/worldview/relay.env` with mode 0600, accessible to root. Generate fresh production keys with `node server/everywhere/main.ts keys` using a private terminal. Add `WORLDVIEW_RELAY_URL=https://your-host.example` without a trailing slash. Keep the three keys distinct. Save the encryption key independently of the server.
3. Install the three units from [everywhere/deploy](../everywhere/deploy) in `/etc/systemd/system/`. Run `systemctl daemon-reload`, then `systemctl enable --now worldview.service worldview-backup.timer`. The service listens on loopback port 8787. The timer maintains a daily encrypted SQLite copy on the server.
4. Point DNS at your host. Use the provided Caddyfile with its hostname placeholder replaced by your real DNS name. Check the config before reloading Caddy. Allow HTTPS and certificate validation. Keep the relay port and Mac API private. Use encrypted disks and separate, access-controlled, off-host backups.
5. In Safari, sign in with the owner key. Save it in a password manager. The phone keeps it for this browser session. **Access** displays last sync, stored bytes, authorized agents, and recent actions. Create a separate expiring key for each assistant. Never paste an owner, encryption or Mac key into an agent or plugin.

### Pair exactly one Mac workspace

Use a private file outside the repository, for example `~/.config/worldview/mac.env`, mode 0600. Fill in these values. The sync key must match the relay. The path must match the actual Worldview data folder containing world.sqlite. Do not run two copies against the same folder.

~~~dotenv
WORLDVIEW_RELAY_URL=https://your-host.example
WORLDVIEW_SYNC_TOKEN=replace-with-mac-key
WORLDVIEW_SYNC_WORKSPACE=/absolute/path/to/workspace
WORLDVIEW_SYNC_INCLUDE=memory,people,books,writing,media
~~~

Start the updated source workspace with this explicit configuration. Using a private file avoids including keys in shell history.

~~~sh
node --env-file="$HOME/.config/worldview/mac.env" --input-type=module -e 'import {createServer} from "vite"; process.env.HYPERSPACE_DATA_DIR=process.env.WORLDVIEW_SYNC_WORKSPACE; const app=await createServer({server:{host:"127.0.0.1"}}); await app.listen(); app.printUrls()'
~~~

For the rebuilt desktop app, quit the running copy first. Use the same four process environment variables when starting the executable. For example, if you put the new app in Applications, run this from Terminal. Adjust the path if needed.

~~~sh
node --env-file="$HOME/.config/worldview/mac.env" --input-type=module -e 'import {spawn} from "node:child_process"; spawn("/Applications/Worldview.app/Contents/MacOS/Worldview",[],{stdio:"inherit"})'
~~~

Check **Sources & activity → Agent access → Worldview Everywhere**. Sync runs on startup, every minute and on **Sync now**. The Mac initiates all transfers.

- Choose only the categories you want to copy. An empty include list supports remote intake without a searchable Mac library. The memory category includes current AI-permitted sources, highlights, projects, accepted context pages and relevant links. Books and writing extend memory with book notes and non-archived writing including drafts. People includes active CRM entries, interaction notes, confirmed relationships and correction preferences. Media includes supported linked files up to 64 MiB each. Whole import archives and credential registries stay local.
- Remote agents with memory permission can read all synced memory. People and media have separate permissions. Use the existing Mac client for per-source restrictions. Names inside note text remain part of that text. A client with Inbox permission sees its own requests only. Revoke a client in **Access**. Exclusions propagate at the next sync. A disconnected replica can be stale.
- Captures and their originals are stored independently from the searchable replica. Removing a published source from search retains its private capture history, previously returned results and backup copies. Revocation prevents further access through that key.
- A signed-in phone queues unsent drafts in encrypted browser storage. Keep the original owner key until the queue is empty. Reopen Capture online to retry. Clearing website storage before upload loses unsent drafts.
- An agent-provided transcript can be reviewed immediately. File-only submissions and direct phone uploads with media wait for the Mac’s Vision, PDF or Whisper extraction. The phone accepts up to 30 files totaling 64 MiB per capture. Review the source before approving. Skipped questions stay unresolved. A new contact or task requires checking its box. Concurrent edits require another review. **Approved** means queued. **Filed** means the Mac acknowledged publication.

## Connect assistants

**Remote MCP** uses Streamable HTTP at `https://your-host.example/api/mcp`. Send an agent key as the Authorization bearer header. For a client using stdio, run `node scripts/memory-mcp-bridge.ts` with WORLDVIEW_MCP_URL and WORLDVIEW_MEMORY_TOKEN in its private environment. The local Mac endpoint is also `/api/mcp`, with the key issued by the desktop UI. Local and remote keys are independent.

**OAuth** is optional for clients that cannot set bearer headers. Use an external authorization server. Set WORLDVIEW_ISSUER, WORLDVIEW_JWKS and WORLDVIEW_SUBJECT on the relay. Require a signed RS256 or ES256 access token with matching issuer and subject, expiry, client_id, the full MCP URL as audience and space-delimited scopes. In **Access**, register the exact OAuth client ID. The effective grants are the intersection of the token scopes and that registration. Client registration and login happen at the external provider. Generate the OAuth plugin with `WORLDVIEW_PUBLIC_ORIGIN=https://your-host.example node scripts/worldview-plugin.ts --mcp`. Use the private output in `data/everywhere-plugin/`. For clients supporting a scoped bearer key, append `--bearer` to the packaging command. An MCP-only package omits the Google Drive dependency unless WORLDVIEW_SHEET is set. The [ChatGPT file parameter](https://developers.openai.com/plugins/reference) accepts authorized file references from HTTPS oaiusercontent.com subdomains. Other download hosts are rejected. Use Safari to retain the original if necessary.

**HTTP** uses POST /api/memory/TOOL with a JSON object. The available tools depend on each grant.

| Action | Tools |
| --- | --- |
| Find evidence | search_memory, read_record, read_passage, get_context, get_timeline, get_project_context, find_connections, get_recent_activity |
| People | search_people, resolve_identity, get_person_context, find_introductions, suggest_followups |
| Submit | capture, capture_attachment, save_conversation, log_interaction, propose_update |
| Review status | get_inbox, get_capture_status, answer_clarification, request_approval |
| Read authorized bytes | read_attachment |

Use `{"requestId":"unique-key","text":"Exact words","context":"Optional context"}` to submit. Repeat the same ID and payload on a retry. Inline files are an array of objects with name, mime and base64 data. Use query for search and id for records. The returned review link needs a separate owner sign-in. A proposed update is a linked addendum. Interaction logging creates a reviewable meeting note. No agent tool can approve publication.

## Optional ChatGPT handoff through Google Drive

Use this when the Google Drive plugin can edit Sheets in the intended ChatGPT session. The relay needs its own restricted Google grant. Your ChatGPT login does not grant a background server access to Drive.

1. Create a dedicated Google desktop OAuth client with Drive and Sheets APIs enabled. Supply WORLDVIEW_GOOGLE_ID and WORLDVIEW_GOOGLE_SECRET in a private local environment file. Run `node --env-file=/private/path/google.env scripts/worldview-drive-pair.ts /private/path/grant.env` on the Mac. Open the printed consent link in your own browser. Only the drive.file scope is requested.
2. Run `node --env-file=/private/path/grant.env server/everywhere/main.ts create-sheet` once. This creates **Worldview Private Inbox** in the authorized account. Keep it unshared. Copy the output WORLDVIEW_SHEET line and the three grant variables to the server’s private environment file. In relay **Access**, issue a dedicated agent key with capture and inbox. Add memory or people only if answers may go through Google. Store that key as WORLDVIEW_DRIVE_TOKEN on the server. Restart the relay.
3. Generate a personal archive using `WORLDVIEW_PUBLIC_ORIGIN=https://your-host.example WORLDVIEW_SHEET=your-sheet-id node scripts/worldview-plugin.ts`. Use this archive to configure Worldview on ChatGPT web and connect Google Drive to the same account. If the personal plugin is already installed, it can discover the private sheet by name, so a second import is unnecessary. The generic ZIP can also locate the sheet by name after confirmation.
4. Try a non-sensitive note. The worker polls approximately every 15 seconds. Check for a receipt and review link. If there is no receipt, check **Access** before retrying with the same request ID. A disabled grant, shared sheet or unavailable worker can delay processing and cleanup.

The sheet passes text and bounded responses. Actual media goes through the web app or a supported direct MCP client. The worker clears processed request and response cells after about 24 hours during normal operation. Google may retain revision history. Keep requests append-only. Do not sort the sheet or store other data there.

## Verify and recover

Run `node_modules/.bin/vitest run tests/everywhere tests/inbox tests/server/memory.test.ts`. Before using real data, test an offline note, a photo and a voice memo, approve on the phone, wake the Mac and confirm one searchable result. Confirm a revoked key fails. The service stores encrypted values in SQLite using AES-256-GCM. Its running process has the key. This design trusts the relay host.

For manual backups run `node --env-file=/private/path/relay.env server/everywhere/main.ts backup /private/path/new-copy.sqlite` with the same WORLDVIEW_RELAY_DIR as the service. Retain the original key separately. To rehearse recovery, copy the snapshot into an empty private directory as relay.sqlite. Start the relay against that directory with the old encryption key, fresh owner and sync keys, Drive disabled, and loopback only. Check drafts, originals, issued clients and sync state before pairing. Revoke stale clients restored from snapshots. Use Worldview’s existing Mac backup workflow for the canonical workspace.

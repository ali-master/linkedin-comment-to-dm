# LinkedIn comment-to-DM campaigns

A self-hosted Bun and Playwright application with a Persian, right-to-left dashboard. Each post has its own keyword list, message, optional link and active switch. The dashboard shows message history, invitations, unique recipients and per-post totals.

This MIT fork builds on [Julien Bonnet's project](https://github.com/julien-bonnet-io/linkedin-comment-to-dm). The [original French guide](README.fr.md) covers the upstream CLI.

> [LinkedIn prohibits automated activity](https://www.linkedin.com/help/linkedin/answer/a1341543) and may restrict accounts. Even a dry run visits profiles. Use offline tests for development. Only contact people who requested the resource.

## Start locally

Use Bun 1.5.0 or newer with built-in SQLite and run these commands from the repository root.

```bash
bun install --frozen-lockfile
bun --bun run playwright install chromium  # Optional when Chrome is available
bun run server
```

Open [the dashboard](http://127.0.0.1:3789). You can create and edit campaigns without a LinkedIn session. The first save creates a private `config.json` using `config.example.json` as its starting point. Existing local configurations take precedence. Back up your local files before updating from the upstream version that tracked config.json.

1. Add the post URL and title. The dashboard resolves LinkedIn short links such as `https://lnkd.in/p/…` to a direct activity URL when saving. If LinkedIn does not expose a public destination, select the post in Reports or paste its direct activity link. Separate keywords with English or Persian commas. Select whole word, substring, exact comment or all comments. Matching ignores case, normalizes Arabic and Persian variants of Kaf and Yeh, and treats a zero-width non-joiner as a space.
2. Enter the complete DM. Use `{firstName}` and optionally `{resourceUrl}`. The per-post message takes priority for both existing and new connections. The preview uses a sample first name.
3. Set your profile slug in run settings. Automatic checks, public replies and accepting incoming requests are off by default. Dry run is on. The scheduler uses server time and starts after the first configured interval. Changes apply to the next run. Do not start a second worker on the same profile.
4. Before a browser run, stop the server, run `bun run login`, sign in manually in the dedicated window and press Enter in the terminal. Restart `bun run server`. On macOS the launcher can use an installed Chrome Canary when stable Chrome and bundled Chromium are unavailable.
5. Review the dry-run report. Disabling the global lock for an auto campaign permits live DMs **and outgoing invitations**. People outside the network only receive their DM after connecting. Previously contacted people are skipped for the same post even if the campaign is deleted and added again.

The history tab filters by post. The displayed DM is the text recorded at send time. Legacy CSV entries may lack message bodies. Counts reflect actions taken by the browser, not delivery receipts. The server rejects edits during runs and stale saves from other tabs.

### Bun runtime

Use the committed `bun.lock` with Bun 1.5 or later. The server uses `Bun.serve` and Web requests, `bun:sqlite` for the existing database, and Bun file and shell APIs for the delivery ledger, CSV and uploads. On macOS and Linux, keep `mktemp` and `chmod` available for private files. Windows uses inherited directory permissions. The only use of the process global is [Bun signal handling](https://bun.com/docs/guides/process/os-signals) during shutdown.

The dashboard build runs Vite under Bun. Playwright still controls Chromium and file-type verifies attachment contents. Their dependencies can use Bun's compatibility layer. The production container runs the built dashboard and Bun directly.

To migrate, stop any previous worker or server, keep the same data directory and run the local installation commands above. The existing profile, configuration, state, CSV, media and SQLite files stay in place. Do not run two workers against the same profile.

## Campaign reports

The React dashboard uses Tailwind CSS, TanStack Query for fetching and refreshing data, and TanStack Table for searching, sorting and paging through posts. Vite builds the dashboard before `bun run server` and `bun run test`. Use `bun run build` before starting `bun server.js` directly. Docker builds the same assets in a separate stage. The [Cult UI](https://www.cult-ui.com/docs/components) Halo controls and analytics chart are bundled locally under the [MIT license](dashboard/ui/LICENSE). The chart uses Persian dates and numbers.

The dashboard follows your system color scheme until you choose light or dark mode with the header button. The browser remembers your choice. Filters and form menus use [Cult UI Halo Select](https://www.cult-ui.com/docs/components/halo-select).

Set your LinkedIn profile slug and add a post by its direct link. Only active campaigns are checked. Scheduled runs update the report from the same post page used to read comments. Opening the dashboard only reads local data. Manual refresh visits active campaign links directly and loads discussion threads. Neither path scans your feed or profile activity. Metrics may be missing or reflect an earlier snapshot if the post page does not display them.

- Pause or remove a campaign to stop future checks and hide its cached discussion. This does not erase the local history.
- Compare campaign posts by impressions, reactions, comments or reposts. Select a bar or a post to search its discussion, hide your own comments, or edit the campaign. Refreshing reports does not send messages.
- Select a post to read the full text. The reader expands LinkedIn's inline text controls before storing the text. Profile mentions, hashtags and web links open separately. Names without a profile link stay plain text. Refresh older snapshots once to collect link destinations.
- Expand or collapse replies in a discussion. Search keeps the parent comments of matching replies visible for context. Refresh existing posts once to capture parent IDs. The reader uses explicit relationships or nesting when available and estimates depth from indentation on flat LinkedIn layouts. Replies whose parent is unavailable appear at the top level.
- The interaction breakdown includes loaded comments and replies, including yours. The audience metrics exclude your own profile. The dashboard marks incomplete reads and keeps previous comments until it obtains a complete snapshot.
- History shows daily DMs or invitations for the last 7, 30 or 90 days in the browser's time zone. The post filter also applies to the complete history below the chart. Drafts and simulations are excluded from sends.

Posts, commenter names, profile identifiers and comment text are stored locally in `campaigns.sqlite` under the profile slug. Keep this database, its sidecar files and backups private. The reader depends on the LinkedIn page layout and the active browser session. Refreshing activity is independent of the delivery scheduler and can access LinkedIn even with the send lock on.

## Campaign studio

Open the two-rule example on the empty dashboard to try the decision builder without connecting to LinkedIn. The input filter decides which comments to consider. With all comments selected, every comment can reach a branch. Add and reorder conditions, then type a sample comment in the simulator. The first matching condition wins. The final card is the fallback. Each card owns its text, resource link, attachment, public reply and reaction.

| Mode | When the worker runs |
| --- | --- |
| Draft Only, the default for new and existing posts without a mode | Save local previews in the Drafts tab. No profile visits, invitations, replies, reactions or sends during collection. |
| Auto with the global send lock enabled | Inspect eligible profiles and report possible actions without sending. |
| Auto with the global send lock disabled | Real messages, invitations and configured public actions are possible during active hours. Existing comments can match. |

The default is to keep the global send lock on. The explicit CLI dry run skips local draft creation as well. A request to `POST /run` cannot switch the lock off. Every post URL in a run override must exactly match a saved active campaign, even in dry runs. Auto mode also requires the entire campaign to match the saved configuration.

On a desktop with a visible browser, use the button in the draft inbox to insert a specific draft into a verified connection's chat. This action opens the profile and can upload the attachment to LinkedIn. It does not submit the message, accept invitations, react or reply. It refuses to overwrite an existing message. Review the chat before sending manually. In headless mode, copy the text from the inbox. The dashboard cannot track manual sends as delivery receipts.

### Example campaign

```json
{
  "title": "Project launch",
  "url": "https://www.linkedin.com/posts/your-post",
  "mode": "draft",
  "active": true,
  "keyword": [],
  "rules": [
    {
      "match": "word",
      "keyword": ["guide", "manual"],
      "dm": "Hi {firstName}, here is the guide you requested. {resourceUrl}",
      "resourceUrl": "https://example.org/guide",
      "reply": "I sent you the guide, {firstName}.",
      "reaction": "like"
    },
    {
      "match": "contains",
      "keyword": ["video"],
      "dm": "Hi {firstName}, which part would you like to see in the demo?"
    }
  ],
  "dm": "Hi {firstName}, thanks for your feedback."
}
```

- Templates support `{firstName}`, `{fullName}`, `{keyword}`, `{comment}` and `{resourceUrl}`. The worker renders text without executing code. The optional entry filter runs before the ordered rules.
- Each branch can attach one PNG, JPEG, GIF, WebP, MP4, MOV or PDF up to 50 MiB, alongside message text and links. The dashboard streams the file to private local storage and verifies its type. LinkedIn can impose different restrictions. If the upload control or attachment preview cannot be verified, the worker stops that message.
- In live auto mode, the branch reaction and reply target the matched comment after the DM. Supported reaction choices are like, celebrate, support, love, insightful and funny. Missing or ambiguous targets fail closed. Explicit branch replies take precedence over the optional global reply templates. Keep global replies off to leave other branches silent.
- Scans create at most one job per post and commenter. The queue retains the first eligible comment. Editing a campaign's rules, URL, content or mode invalidates its old jobs. Removing a campaign deletes its queued jobs. Delivery history is kept. Uploaded files remain private on disk until removed manually.
- The scheduler polls after each run. Its optional fixed interval starts at 30 seconds. The dashboard also controls the delay between profile visits on the same post. Read all posts before processing conversations, batch database writes and page through 50 drafts at a time. Delivery is serial and subject to browser latency, active hours, the per-post visit budget and daily quotas. The worker does not receive real-time webhooks.

## Docker Compose

Create a private `.env` file with a long random `BOT_TOKEN`. Set `TZ` if you want a time zone other than Asia/Tehran.

```bash
# For a fresh checkout without a .env file
(umask 077 && test ! -e .env && echo "BOT_TOKEN=$(openssl rand -hex 32)" > .env)
docker compose up -d --build
docker compose logs -f dashboard
```

The service restarts unless stopped. Docker publishes only 127.0.0.1:3789. For a remote server use an SSH tunnel, for example `ssh -L 3789:127.0.0.1:3789 user@server`. Enter the token in the dashboard. The browser keeps it in memory. All API requests require the `x-bot-token` header when a token is configured. A non-loopback server bind requires a token.

The named volume at `/data` holds the config, private browser profile, CSV and delivery state. Keep it private and backed up. The container runs headless and has its own session. For an interactive login on a Linux host with a trusted X11 desktop, stop the service and use the same volume. Run these commands from the graphical session. The container needs permission to read the X authority file.

```bash
docker compose stop dashboard
docker compose run --rm --user 0:0 -e DISPLAY -e XAUTHORITY=/tmp/auth \
  -v /tmp/.X11-unix:/tmp/.X11-unix:ro -v "${XAUTHORITY:-$HOME/.Xauthority}:/tmp/auth:ro" \
  dashboard sh -c 'cp /tmp/auth /tmp/login-auth && chown pwuser /tmp/login-auth && runuser -u pwuser -- env XAUTHORITY=/tmp/login-auth bun login.js'
docker compose up -d
```

For a server without a graphical session, provision a private desktop first or use the local Bun workflow. Never publish the browser profile or expose a desktop port. Use `docker compose down` without `--volumes` to preserve the data.

## Tests

```bash
bun run test
# Run the complete browser test in isolation after building the image
docker build -t linkedin-dm-test .
docker run --rm --network none -e BROWSER_TEST=1 -v "$PWD/test:/app/test:ro" linkedin-dm-test bun test --isolate
```

The browser test uses a temporary data directory, simulated posts and profiles, and intercepted browser requests. It exercises token access, the dashboard, per-post delivery, dry runs, repeat runs and history filtering. No account is needed.

## Delivery behavior

Each active campaign loads comments, checks its own keywords and skips the author's slug and repeat commenters. Existing connections can receive the DM directly. If accepting incoming invitations is enabled, the worker can accept a request before sending. For outgoing requests it revisits matching profiles after the configured delay. By default it checks pending invitations at most once per hour for 21 days.

When enabled, generic public replies use the global reply templates. Questions and longer comments can be left for manual responses. The private DM still goes out.

## Configuration in `config.json`

| Key | Purpose |
|---|---|
| `posts[].mode` | `draft` by default, or explicit `auto` |
| `posts[].rules` | Up to 30 ordered conditions. The post itself provides the fallback action. |
| `pollSeconds` | Fixed polling delay in seconds. Zero uses the configured interval range. |
| `gapSeconds` | Profile visit spacing. Zero uses the configured delay range. |
| `posts[].title` | Internal campaign label |
| `posts[].dm` | Message template for this post. Omit to use the global templates. |
| `autoRun` | Run periodically while the dashboard server is running |
| `posts[].url` | Post URL (`···` then "Copy link to post") |
| `posts[].keyword` | Keyword, or list of keywords (`["GUIDE", "interested"]`). `""` = every comment enters the rules |
| `posts[].match` | `contains` (default: keyword anywhere), `word` (whole word), `exact` (the comment is just the keyword) |
| `posts[].resourceUrl` | Link sent by DM |
| `posts[].active` | `false` to stop tracking a post |
| `mySlug` | Your `linkedin.com/in/xxx` handle, so your own replies are ignored |
| `dryRun` | `true` = the global send lock is on. Local campaigns can still prepare drafts |
| `replyToComments` | Reply under comments |
| `acceptIncomingInvites` | Accept invitations from commenters |
| `humanReply` | Comments that deserve a real answer: `onQuestion` (contains "?"), `minWords` (long comment). The DM still goes out, but no automatic public reply (`needs_human_reply` in the report) |
| `maxProfileVisitsPerRun` | Max profiles visited per run |
| `dailyMaxDMs` / `dailyMaxInvites` | Daily quotas |
| `activeHours` | Local server hours, e.g. `[8, 21]`. Use `[0, 24]` for all hours. Daily limits still apply. |
| `watchIntervalMinutes` | Random delay between runs (watch mode) |
| `delayBetweenPeopleSeconds` | Random pause between two people |
| `headless` | `true` = no browser window (servers). Default `false` |
| `messages.dm` | DM text, or list of variants (one picked at random). Variables: `{firstName}`, `{resourceUrl}` |
| `messages.dmNewConnection` | Optional: DM for people who just accepted the invitation |
| `messages.replyDm` / `replyInvite` | Public replies under the comment, one picked at random |

## Option A: standalone

```bash
bun run dry     # simulation: visits profiles, shows what would happen
bun run start       # run saved campaigns using the mode and global lock
bun run watch   # loops every 12-20 min (Ctrl+C to stop)
```

## Option B: driven by n8n, Make or Zapier

The bot becomes a small local server; the orchestrator decides when it runs and sends the leads wherever you want.

```bash
bun run server  # listens on http://localhost:3789
```

| Call | Purpose |
|---|---|
| `GET /health` | `{ ok, busy, lastRun }` |
| `POST /run` | Starts a run and returns the report. Optional body: `{ "dryRun": true, "posts": [...] }` |
| `GET /leads` | `leads.csv` as JSON |

Report returned by `POST /run` (excerpt):

```json
{
  "ok": true,
  "dryRun": false,
  "posts": [{ "post": "7390000000000000000", "comments": 42, "matches": 18, "toProcess": 6 }],
  "events": [
    { "action": "dm_sent", "name": "Jane Doe", "profileUrl": "https://www.linkedin.com/in/jane-doe/", "comment": "Great, GUIDE please" },
    { "action": "invited", "name": "Bob Martin", "profileUrl": "https://www.linkedin.com/in/bob-martin/", "comment": "guide!" }
  ],
  "counters": { "date": "2026-11-01", "dm": 1, "invite": 1 }
}
```

Possible actions: `dm_sent`, `already_received`, `invited`, `invite_pending`, `invite_accepted`, `invite_declined`, `dm_failed`, `invite_failed`, `daily_dm_limit`, `daily_invite_limit`, `unknown_relation`, `comment_replied`, `needs_human_reply`, `comment_not_found`, `error`, and in dry run `would_dm`, `would_invite`, `would_accept_and_dm`.

**n8n**: import `n8n-workflow.json` (Workflows > Import from File). Simplest setup: n8n on the same machine.
With n8n in Docker: start the bot with `HOST=0.0.0.0` and a `BOT_TOKEN`, and use `http://host.docker.internal:3789` in the Config node.

**Make or Zapier** run in the cloud and can't reach `localhost`. Either run the bot on a server (below), or expose it through a secure tunnel such as Cloudflare Tunnel (`cloudflared tunnel --url http://localhost:3789`). In both cases set a `BOT_TOKEN` and send it in the `x-bot-token` header. Their code steps can hold the logic (filters, conditions, variants), not the browser.

```powershell
# Windows PowerShell
$env:HOST="0.0.0.0"; $env:BOT_TOKEN="a-long-secret"; bun run server
```

## On a server (VPS), computer off

A Linux VPS with 2 vCPU / 4 GB RAM is enough (a few euros a month). On Ubuntu:

```bash
# Bun 1.5.0+ installed, then in the bot folder:
bun install --frozen-lockfile
bun --bun run playwright install --with-deps chromium
sudo apt install -y xvfb          # virtual screen for Chrome
```

- **LinkedIn login**: run `bun run login` once on the server, through a temporary remote desktop (VNC). Your computer's session can't be copied: Chrome encrypts it per machine.
- **Background run**: `xvfb-run bun run watch` (or `xvfb-run bun run server` if an orchestrator drives it), kept alive by `pm2` or `systemd`.
- `"headless": true` avoids xvfb, but a windowless browser is easier to detect.
- LinkedIn will see a datacenter IP address: expect a security check in the first days, keep volumes modest.

## Generated files

- `campaigns.sqlite` and its sidecars store queued jobs and draft text. Keep them private.
- `media/` contains uploaded files.

- `state.json`: memory (who got what, who was invited). It includes DM text and prevents repeat sends.
- `leads.csv`: history (date, name, profile, status, comment).
- `.browser-profile/`: your LinkedIn session. **Never share it.**

## Built-in safeguards

- One DM per person and per post, even if they comment several times
- Checks visible conversation history for the same message or a legacy resource link
- Serial delivery, configurable spacing, daily quotas and active hours
- Stops immediately if LinkedIn asks to log in again or shows a checkpoint

## When something breaks

LinkedIn changes its interface regularly. Inspect the `SEL` object in `bot.js` and the scoped locators in `actions.js`: when a step fails (the log shows `⚠️`), it is usually a selector to update. Works with LinkedIn in French or English.

## Risks

LinkedIn's terms of use forbid automation: the main risk is a temporary account restriction. Keep volumes modest (default quotas are conservative), don't run several automation tools at once, and use it at your own risk.

## License

MIT, see [LICENSE](LICENSE). By [Julien Bonnet](https://no-mad.io).

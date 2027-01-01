# Chooser

Choose a winner. Be transparent. Keep it fun. **<https://chooser.famantics.com>**

A random pick people can watch. Add some names, choose a start time and share a
watch code. Names are drawn at random until one of them has been picked, say,
101 times. Each name has its own pane that shouts when it's picked and fills up
as it gets closer to winning, with a leaderboard and running commentary.

Afterwards the same link shows the results: standings, how the race went, every
pick, a replay, and a check that the draw was fair.

## Run it

Needs Node 22 or later.

```sh
npm run setup      # once: dependencies and test browsers
npm run dev        # http://localhost:4280, or /demo for a finished battle
npm test           # draw, API and race logic
npm run test:e2e   # whole battles in laptop and iPhone browsers
npm run test:azure # the built app on local stand-ins for Azure
```

The last one also needs the Azure Functions Core Tools (`func`), and it's the only
test of the table storage code. Run it after changing `api/src/store-table.js`,
routes or headers.

The dev server keeps battles in memory, so restarting it clears them.

## Deploy it

Push to `main`. GitHub Actions runs every test, publishes the site, then checks
that it's live. Pull requests run the same tests without publishing.

It runs on Azure Static Web Apps (the site and its API) and one Table Storage
table. Undoing a release, first-time setup and where to look when something is
wrong are in [docs/operations.md](docs/operations.md).

- **Who can create battles.** Anyone
  ([ADR-0001](docs/decisions/0001-let-anyone-create-a-battle.md)). A host
  passcode is built in but switched off. Watching never needs one.
- **Search engines** are asked not to list any page.
- **Cost.** The Free plan covers the site and API (100 GB of traffic a month).
  Storage is billed by use: one small row per battle, check-in and
  chat message.
- **Storage key.** The API built into Static Web Apps can't use a managed
  identity, so the storage account key is kept in the app's settings. That
  account holds nothing else.
- **First visit.** An idle API takes a few seconds to wake up. Waiting viewers
  keep it awake, so this doesn't affect the start.
- **Health.** `/api/livez` and `/api/readyz`. The second one checks storage.

## How it works

A secret seed, made when the battle is created, decides every pick. What has
happened so far depends only on the seed, the start time and the current time.
So there are no timers, sockets or background jobs, and a restart in the middle
of a battle loses nothing.

- **No peeking.** Browsers ask for new picks every 2 seconds and get only those
  due within the next 4. The seed is published once the battle is over.
- **Checkable.** A SHA-256 fingerprint of the seed, names, target and code is
  public from the start. The results page redraws the battle from the seed in
  the viewer's own browser and compares.
- **Limits of that.** Whoever can read the storage table could look up a seed
  early. The site says so on its "How it works" page.
- **Privacy.** No accounts, cookies or trackers. The host can remove a battle at
  any time, which erases the names. Otherwise it stops opening 90 days after it
  finishes, and is erased the next time someone visits the home page. (Functions
  in Static Web Apps can't run on a schedule.)
- **The crowd.** Viewers can check in with a name, on trust, then cheer and chat.
  Everyone with the watch code sees it. Each check-in and message is one small
  row, deleted a day after the battle. If this part fails, the battle carries on.
- **Link previews.** The home page has fixed preview tags. `/w/CODE` is served by the API, which adds the prize to the
  page's preview tags. Never the names or the winner, since messaging apps keep
  copies. `npm run preview-image` redraws the picture.

| Where | What |
| --- | --- |
| `api/src/shared/draw.js` | The draw, shared by the API and the browser |
| `api/src/app.js` | All API behaviour, independent of the host |
| `api/src/watch-page.js` | Link previews |
| `web/js/stage.js` | Panes, leaderboard and winner |
| `web/js/crowd.js`, `chat.js` | Check-in, cheers and chat |
| `web/js/results.js`, `chart.js` | Results, replay and race chart |
| `web/staticwebapp.config.json` | Routes and security headers |
| `infra/main.bicep` | Azure resources |
| `.github/workflows/ci.yml` | Tests and deployment |
| `docs/decisions/` | Why things are the way they are |

## Accessibility

Built to WCAG 2.2 AA, with automated scans of every screen in the browser tests.

- Screen readers get key moments (lead changes, halfway, the last few picks, the
  winner), not every pick. Scores can be read at any time.
- "Less motion" follows the system setting and can be switched on the page.
- Picks move things but never flash them. Viewers can pause their own screen.
- Past eight names, colours repeat with a pattern, and the name is always shown.
- The race chart has a slider that works by keyboard, and a table version.

## Limits

2 to 50 names, 3 to 10,000 picks to win, 30 seconds to 10 minutes, up to a year
ahead.

Fonts are Anybody and Atkinson Hyperlegible Next, under the SIL Open Font
License (`web/fonts/`).

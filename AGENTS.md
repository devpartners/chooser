# Chooser

A random draw people watch live, at <https://chooser.famantics.com>. Start with
[README.md](README.md), which says how it works and where things are. Read
[docs/decisions/](docs/decisions/README.md) before changing what a record covers.

## Rules

- **A push to `main` goes live.** Work on a branch and open a pull request.
- **This repo and its Actions logs are public.** No subscription, tenant or
  account IDs, keys or email addresses in code, docs or workflow output.
- **Never change how an existing draw version behaves** (`api/src/shared/draw.js`).
  Finished battles must still verify. The label `choose-randomly/1` is part of
  every published fingerprint, so it keeps the app's first name.
- **Never send the seed, or picks that aren't due, before a battle ends.**
- **Never commit a photo of a person.** Git history can't be taken back. Billy's
  photo on the practice board is added on deploy ([how](docs/operations.md)).
- **No trackers, cookies or third-party requests.** "How it works" promises this,
  and the content security policy enforces it. If what's stored changes, change
  that page too.
- **Accessibility is WCAG 2.2 AA.** The browser tests scan every screen.
- The site is called "Chooser". Write "FamAntics" with a capital A.

## Test

```sh
npm test            # seconds
npm run test:e2e    # about 2 minutes
npm run test:azure  # about 30 seconds; the only test of store-table.js, routes and headers
```

The last two can run at the same time. CI runs all three on every pull request.

Scripts follow the DevPartners conventions: `--help`, `--dry-run` where they
change something shared, and `--subscription` on every `az` command.

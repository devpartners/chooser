---
status: accepted
date: 2026-12-31
decision-makers: Bill Wilder
---

# Run on Static Web Apps Free, without the kit's app seed

## Context and Problem Statement

Chooser arrived as a finished app: static pages, a small API and one storage
table. DevPartners agent-kit has a full app seed (containers, SQL, telemetry,
alerts). How much of it should this app take on?

## Considered Options

- Keep the app's own design, and take only the kit's conventions
- Rebuild it on the kit's app seed

## Decision Outcome

Chosen option: "Keep the app's own design, and take only the kit's
conventions", because the seed is far heavier than this app needs. From the kit
it takes the script, health check, accessibility, dependency and decision
record conventions, and a place in EffAz-Run.

It has its own resource group, apart from the `famantics` app. Its DNS record
is DNS-only, as `app.famantics.com` is, so Azure manages the certificate.

### Consequences

- Good, because hosting is free, and only storage is billed.
- Bad, because the API in Static Web Apps can't use a managed identity, so the
  storage key sits in the app's settings.
- Bad, because the Free plan has no SLA, and an idle API is slow to wake.
- Bad, because nothing tells anyone when the site is down. That question is
  [in the backlog](../decision-backlog/know-when-the-site-is-down.md).

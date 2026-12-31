---
status: accepted
date: 2026-12-31
decision-makers: Bill Wilder
---

# Let anyone create a battle

## Context and Problem Statement

Chooser is on the public web at `chooser.famantics.com`. Watching never needs
a passcode, but creating can. Who may create a battle?

## Considered Options

- Open to anyone
- A host passcode

## Decision Outcome

Chosen option: "Open to anyone", because Bill chose it over a passcode, having
been told that creating has no rate limit and that what people type appears
under the FamAntics domain.

### Consequences

- Good, because anyone can run a draw without asking for access.
- Bad, because anyone can put any title, names or chat on a FamAntics address.
  Search engines are asked not to list any page.
- Bad, because nothing limits how many battles are created. A $5 monthly budget
  emails the owners. It doesn't stop anything.
- Neutral, because the passcode is still built in. To turn it on, run
  `scripts/provision-azure.sh` with a passcode instead of `--open`.

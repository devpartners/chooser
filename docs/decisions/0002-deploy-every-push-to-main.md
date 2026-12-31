---
status: accepted
date: 2026-12-31
decision-makers: Bill Wilder
---

# Deploy every push to main that passes the tests

## Context and Problem Statement

GitHub Actions should make deploying convenient. The famantics repo deploys
only when someone pushes a `v*` tag. What should start a deploy here?

## Considered Options

- Every push to main, once all tests pass
- A version tag

## Decision Outcome

Chosen option: "Every push to main, once all tests pass", because this is a
small app and a tag would add a step to every release.

### Consequences

- Good, because merging is all it takes to release.
- Bad, because anything merged goes live, so the tests are the only gate.
- Neutral, because releases are known by commit, which `/api/readyz` reports,
  not by version number.

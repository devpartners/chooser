# How should we find out that the site is down?

The deploy checks the site once. After that nothing watches it.

## Known so far (2026-12-31)

- `/api/readyz` checks storage and answers 503 when it can't be reached.
- agent-kit ADR-0007 has each workload ship three alert rules (`/readyz`
  availability, failed requests, latency) that go to the shared action group.
  They need an App Insights component, which this app doesn't have.
- "How it works" tells visitors there are no trackers. Server telemetry would
  need to keep that true.

## Options

- An availability test on `/api/readyz` only, with one alert
- App Insights with all three baseline alerts
- Nothing, while the app is small

## Unknown

- What an availability test would cost each month at a useful interval.
- Whether regular checks would also keep the API awake, and so cure the slow
  first visit.

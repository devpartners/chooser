# Decisions

Architecture decision records for this repo: one file per decision, in
[MADR 4.0](https://adr.github.io/madr/) format. Before changing something a
record covers, read the record, whether you are a person or an agent. How
records are kept is [ADR-0000](0000-record-decisions-in-madr.md).

Questions nobody has decided yet are in
[`../decision-backlog/`](../decision-backlog/README.md), not here.

## Records

| ADR | Decision | Status |
|---|---|---|
| [0000](0000-record-decisions-in-madr.md) | Record decisions as MADR 4.0 Bare Minimal files, with a backlog beside them | accepted |
| [0001](0001-let-anyone-create-a-battle.md) | Let anyone create a battle | accepted |
| [0002](0002-deploy-every-push-to-main.md) | Deploy every push to main that passes the tests | accepted |
| [0003](0003-run-on-static-web-apps-free-without-the-kits-app-seed.md) | Run on Static Web Apps Free, without the kit's app seed | accepted |

## Adding one

1. Copy [adr-template.md](adr-template.md) to `NNNN-title-with-dashes.md`,
   using the next free number.
2. Fill in `status`, `date` and `decision-makers` in the front matter.
3. Write the four sections, and add a row to the table above.

To change a decision, check with its decision-makers first, then change its
record in place. Git history keeps the earlier wording. If a new record
replaces an old one, set the old one's status to `superseded by ADR-NNNN`.

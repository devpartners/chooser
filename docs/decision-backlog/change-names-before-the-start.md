# Should a host be able to fix names and add people until a cutoff?

A host may spot a typo in a name, or want to let someone in late. Today the
list is fixed when the battle is created. The only way to change it is to
remove the battle and make a new one, which has a new link and an empty chat.

This is wanted, but not scheduled. It changes what "How it works" promises, so
it needs a decision record before it's built.

## Known so far (2027-01-01)

- **A typo fix can't change who wins.** `drawPicks()` uses the number of names,
  not the names. Picks are positions in the list.
- **Adding or removing someone is a new draw.** The number of names changes, so
  the picks and everyone's odds do too.
- **Either one changes the fingerprint,** which covers the whole list. A browser
  that saved the earlier one would say "Don't trust this result".
- Waiting pages already pick up a new title or start time. They check every 5
  seconds in the last 15 minutes, and every 30 seconds before that. They ignore
  changes to the names and the fingerprint.
- Someone checked in under a name that is then corrected keeps the old one until
  they check in again.
- "How it works" says the host can't swap the names, and that the fingerprint
  seen before the start can't be changed later.

## Options

- **Both, as one feature (suggested).** Only the host can change the list, until
  a cutoff at least a minute before the start. Then it locks and the final
  fingerprint is published. Everyone watching sees what changed.
- **Typo fixes only.** The odds and the winner stay the same, but it needs nearly
  all the same work on fingerprints.
- **Neither.** Hosts keep removing and recreating the battle.

## Unknown

- **When the cutoff is,** and what "Start now" does while the list is still open.
- **Whether the seed stays the same after a change.** If it does, the earlier
  fingerprints can still be checked at the end against the earlier lists. But
  anyone able to look up the seed could then add names until they liked the
  result. A new seed each time would let them redraw instead.
- **What to tell someone who saw an earlier fingerprint** and didn't come back
  before the start. They need an explanation, not a warning, and a real mismatch
  must still get the warning.
- **Whether hosts can also remove people,** and whether earlier names stay
  visible in the list of changes.
- **How to release it** without false warnings on pages that were already open.

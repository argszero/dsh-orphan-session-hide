# @argszero/dsh-orphan-session-hide

Background runs a host app makes over ACP show up in the web session list as chats the user never started. This filters them out.

## The gap

A host application can drive DSH over ACP for internal work — a memory upkeep run, a periodic check — with a temporary working directory it deletes when the run ends. The Session is persisted like any other, so the web list grows an "Ungrouped" chat whose title is the injected prompt, and it can never be grouped because its recorded `cwd` no longer exists.

The list already hides delegated work **by provenance**: `ApiSessionList` drops rows whose header origin is `subagent` or `side` (`packages/api/session-controller/src/list.ts:183`). A background run over ACP carries no origin at all, so that rule cannot see it. Reported in Discussion #15576, where the ask was for an origin marker plus grouping; this plugin supplies the part that needs nothing from the host.

## What it does

It shadows the Remote `list` method on the Session controller and drops a row when **all three** hold:

| condition | why |
| --- | --- |
| the row names a `cwd` | a row without one has nothing to test |
| it holds no live Agent (`agentAvailable !== true`) | a running session must stay visible |
| that `cwd` is **gone** and sat under a temporary root | the signature of a finished background run |

Everything else is kept, and the list value is returned **as the very object the core produced** when nothing is dropped — a read this plugin did not change is a read nothing downstream can observe.

## Why the third condition is that narrow

An existence check cannot tell a deleted temp directory from an unmounted external drive, and hiding a user's real sessions because a drive is offline would be far worse than one stray chat. So a missing `cwd` outside the temporary roots is **kept**, which covers `/Volumes/…`, network mounts and any workspace that moved.

Temporary roots default to the OS temp directory plus its conventional spellings, and are configurable when a host uses its own scratch area.

## Install

```sh
dsh plugin add github:argszero/dsh-orphan-session-hide#v0.1.0
```

No npm release; the git channel is the distribution channel. Mounted, it takes effect on the next list read.

## Configuration

Every key is optional.

| key | default | meaning |
| --- | --- | --- |
| `mode` | `'hide'` | `'hide'` drops the row; `'report'` counts it and returns the list unchanged; `'off'` mounts nothing |
| `tempRoots` | OS temp directory, `/tmp`, `/private/tmp`, `$TEMP`, `$TMP` | roots a background run's `cwd` must sit under |
| `report` | `true` | one log line per hidden row, bounded by `maxLogged` |
| `maxLogged` | `5` | rows logged per mount before logging stops; `0` silences the lines and keeps the filtering |

```yaml
- insert:
    - id: orphan-session-hide
      name: '@argszero/dsh-orphan-session-hide'
      config:
        mode: report
```

An unrecognized `mode` reads as `hide`, not as `off`: a typo should not quietly stop the filter. An empty `tempRoots` or a negative `maxLogged` throws at load rather than disabling it.

Start with `mode: report`: it logs each row it would drop and returns the list untouched, so the count is evidence before anything disappears.

## What it deliberately does not do

- **It does not add provenance.** The marker #15576 asks for would have to be written into the session record by the host and the core; this plugin reads what is already there and never writes a session.
- **It does not hide a session that is running.** `agentAvailable` wins over every other rule.
- **It does not hide a missing directory outside a temporary root.** See above: an unmounted drive looks identical, and only one of the two should vanish.
- **It does not delete anything.** The Session, its events and its search hits are untouched; only the one list read stops offering the row, and unmounting restores the list.
- **It does not cover search.** `search` is a separate Remote method with its own result shape; this plugin changes `list` only.
- **It does not survive its own unmount.** Unloading restores the controller: the inherited method when there was no own property, and an outer plugin's wrapper when there was one. A wrapper installed after this one is left in place.

## Tests

31 cases across `test/rule.spec.mjs` and `test/plugin.spec.mjs`. The suite pins the boundary that matters — `/tmpfoo` is not inside `/tmp` — and the identity rule: a read that removes nothing returns the core's own object.

The red proof is `red-proof.py`: 21 arms, each applying one exact replacement to the built module and asserting the replacement landed exactly once. Every arm turns its own test red, and the unmutated control is green.

## Licence

MIT.

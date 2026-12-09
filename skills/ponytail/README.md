# Ponytail skills (bundled)

Four skills of [Ponytail](https://github.com/DietrichGebert/ponytail) (MIT, see LICENSE), copied unchanged from commit ebd8654 (version 5.3.3):

- `ponytail`: lazy senior dev mode, the smallest change that fully solves the task
- `ponytail-review`: review a change (bugs, safety, load, tests, what to cut)
- `ponytail-audit`: the same check for a whole repository, ranked
- `ponytail-debt`: list the `shortcut:` comments as a ledger

`ponytail-help` and `ponytail-gain` are left out: they describe Claude Code's band and the upstream benchmark files, which this app does not have.

The app installs them into the skill store on first start (`src/lib/plugins/ponytail-skills.ts`). They can be turned off or removed in Settings, Agent, Skills, and a removed one is not put back.

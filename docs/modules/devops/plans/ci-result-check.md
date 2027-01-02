# One CI check that a pull request can require (D-063, D-119)

| | |
|---|---|
| **Issue** | none (branch `claude/project-thread-3sjxqe-ci`) |
| **Module** | `.github/workflows/ci.yml`, `label.yml` |
| **Status** | Accepted (owner, 2027-01-02). One PR, this plan in its first commit |
| **Size** | about ½ day |

## Why

GitHub can refuse a merge until a named check passes. CI skips pull requests that change only docs, and a check of a workflow skipped by path stays pending for good, so requiring today's checks would block every docs-only pull request.

## The change

- CI starts on every pull request. A short first job, *What changed*, compares the merge with its base.
- The three check jobs run only when something other than `docs/` and `*.md` changed.
- **CI result** always runs, and is the only check to require. It passes when all three passed, or when none was needed; it fails if *What changed* failed, since GitHub counts a skipped job as passed.
- Labels move to a workflow of their own, `label.yml`. `deploy:staging` still runs the checks and deploys; other labels still run nothing. In the first version they started CI too, under another name, and the test showed GitHub then no longer counting the pull request's failed run.
- Pushes to `staging` and `main`, and the deploys, don't change.

## Proof

Pull requests made for it and closed again: docs only, a passing code change (this one), and a failing one, with a label added to the failing one.

## Then

The owner's branch settings require **CI result**: on `staging` once this is merged, on `main` once it is released there.

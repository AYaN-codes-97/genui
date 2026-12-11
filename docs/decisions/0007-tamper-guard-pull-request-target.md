---
type: Architecture Decision
title: 0007 Tamper guard runs from main's workflow
description: The tamper guard triggers on pull_request_target, so a pull request cannot edit the workflow that judges it.
status: draft
tags: [adr, harness, ci, security]
generated: { by: github-copilot/claude-opus-5.5, at: "2026-12-11T18:42:00Z" }
---

# 0007 Tamper guard runs from main's workflow

Supersedes [0005 Tamper guard](0005-tamper-guard.md). The rules in
[tamper.ts](../../tools/harness/src/tamper.ts) and the `harness-change` label are unchanged;
only the way the workflow runs changes.

## Context

ADR 0005 ran the guard's code from `main`, but kept the `pull_request` trigger, which runs
the pull request's own copy of the workflow file. A pull request could change
`tamper-guard.yml` to `exit 0` and the required check would pass. The same holds for
`ci.yml`, and the guard is what flags edits to `.github/`, so one pull request could switch
off both checks. Requiring a workflow from a trusted repository is an organization ruleset
feature; this personal repository doesn't have it.

## Decision

* `tamper-guard.yml` triggers on `pull_request_target`. GitHub always takes that trigger's
  workflow file from the default branch, so a pull request cannot change the check it is
  judged by.
* 0005 rejected `pull_request_target` because it runs with the base repository's token and
  secrets. That risk comes from running pull request code. The guard doesn't: it reads the
  pull request as git objects with `git diff`. These rules keep it that way:
  * `permissions: contents: read`, and both checkouts use `persist-credentials: false`.
  * Never install, build or run anything from the pull request checkout (`pr/`): no
    `npm ci`, no scripts. The guard needs only Node built-ins.
  * No dependency cache. `pull_request_target` shares `main`'s cache, so a poisoned entry
    would reach trusted runs.
  * The job runs only for pull requests from this repository. Fork pull requests get no
    run, so they can't meet the required check. Never set `allow-unsafe-pr-checkout`.
  * The pull request checkout pins `ref` to the head commit. Without it,
    `pull_request_target` checks out `main`.
  * The bootstrap fallback from 0005 (run the pull request's copy of the guard when `main`
    has none) is gone. Under `pull_request_target` it would run pull request code.
* Rollout takes two pull requests, because a check can't run on the pull request that
  installs it. The first adds `pull_request_target` next to `pull_request`. The second,
  opened after the first merges, removes `pull_request`.

## Consequences

* Editing `tamper-guard.yml` or `ci.yml` without the `harness-change` label fails the
  required check.
* With the label, the pull request's own `ci.yml` still runs, so `verify` can be faked in a
  labelled pull request. The guard still lists every protected file as a warning: read the
  `.github/` diff line by line before adding the label.
* A change to `tamper-guard.yml` takes effect only after it merges. To test one, merge it
  and open a throwaway pull request.
* The repository is public, and since 2026-12-02 GitHub blocks `pull_request_target` in
  public repositories unless an Actions event policy allows it. Without one, runs end as
  `startup_failure` with no jobs. The repository policy "allow tamper-guard
  pull_request_target" (Settings, Actions, Policies) allows only `pull_request_target`, and
  only for `tamper-guard.yml`.

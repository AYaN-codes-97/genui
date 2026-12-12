---
type: Architecture Decision
title: 0008 Black-box acceptance tests
description: Tests written from the signed-off spec before a feature exists, kept in a protected folder the implementer must make pass but cannot edit.
status: draft
tags: [adr, harness, testing, factory]
generated: { by: github-copilot/claude-opus-5.5, at: "2026-12-11T20:22:25Z" }
---

# 0008 Black-box acceptance tests

## Context

The implementer agent ([ADR 0006](0006-first-agent-worker.md)) writes the code and the
tests for it. When the same agent misreads the spec, the code and the tests agree with each
other and both are wrong. `tamper-guard` stops tests being weakened, but not tests that
were wrong from the start.

## Decision

* Before an issue is implemented, a human or a different agent writes acceptance tests for
  it from the signed-off spec (for Phase 2, [chat-api.md](../designs/chat-api.md)). They
  merge to `main` first, in their own pull request.
* The tests live in `tests/acceptance/src/` and are black-box: they start the real server
  with `node apps/server/src/main.ts`, talk to it over HTTP and the event stream, and import
  only `@genui/shared` and Node built-ins. They never pass `GEMINI_API_KEY`, so the server
  uses the echo provider and no real model is called.
* `tests/acceptance/` is a protected path in `tamper-guard`. Adding or changing a test there
  needs the `harness-change` label; an implementation pull request that edits one fails.
* They run in their own Vitest project: `npm run test:acceptance`. `npm test` and
  `npm run verify` exclude them, so `main` stays green while features are still missing.
* CI runs them in an `acceptance` job that reports but is not required. When Phase 2 is
  complete, `acceptance` joins the required checks in the ruleset.

## Consequences

* The implementer sees the tests (they are locked, not hidden). Testing only what a user can
  observe makes them hard to satisfy with a special case.
* Behaviour a black-box test can't reach, such as each provider failure code, stays with the
  implementer's unit tests and with review.
* Like the server's own tests, they need loopback networking.
* Every new acceptance test is a harness change that a human approves; that review is where
  the spec gets checked a second time.

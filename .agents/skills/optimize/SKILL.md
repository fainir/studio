---
name: optimize
description: "Measure and optimize one SiteOrigin Builder performance issue or slow workflow. Use for a performance investigation, an optimization with before and after results, or a benchmark-backed pull request. Run with $optimize in Codex or /optimize in Claude Code."
argument-hint: "<issue number, URL or surface> [--budget Nh] [--no-pr] [--dry-run]"
---

# Optimize

Take a real user action from a reproducible baseline to a measured improvement. Report an honest null result when nothing improves. Use one branch and one pull request per subject.

Accept a number, issue URL, description of a slow surface or specific benchmark request. Honor the user's scope and time limit. By default allow four hours. With `--dry-run` stop after phase 3. With `--no-pr` leave the verified changes committed locally. Never merge, push to a shared branch, force-push or discard someone else's work.

State the goal and report progress at phase changes. Keep a ledger in `.tmp/optimize/<slug>/ledger.md` with the request, starting SHA, current best commit, precommitted protocol, each hypothesis, results paths and stamped SHAs, checks and decisions. Update it at each phase. After an interruption read it before continuing. Keep scratch files under `.tmp/`. Stay with running measurements until they finish.

## 1. Intake

Read the repository instructions and the relevant sections of [the benchmark guide](../../../scripts/perf/README.md). The guide and current runner are authoritative for supported flags and measurements. For an issue, read its comments, acceptance and blockers. For a named surface, search open `performance-optimization` issues. If none covers it, work from the request. Verify any apparent blocker against the current code.

Fetch `origin/develop`. Use the assigned worktree and branch when provided, otherwise start a clean topic branch from it. Record machine, OS, power mode and background load. Use AC power where possible. Keep builds, tests, indexing and other work off the benchmark machine during measurements. Never stop someone else's work.

## 2. Choose and freeze the scenario

Read the action, predicate and measurements in `scripts/perf/scenarios.ts`, and the inputs in `fixtures.ts`. Other surfaces have their own commands, including `perf:render`, `perf:bridge`, `perf:git`, `perf:prompt` and `perf:static`. Use the benchmark that exercises the user's workflow. For costs that can grow with the project, use both small and large fixtures.

- Reuse existing actions and checks. Add missing metrics or a new scenario as described in the guide. Prove the predicate detects a broken feature on a disposable branch or worktree. Three iterations must report a failed case with no timings and exit 1. Test the measurements on a synthetic trace, including missing marks.
- Keep any harness, fixture and instrumentation changes in a separate commit before optimization. This is the baseline commit. If the harness already suffices, the branch point is the baseline. A later fix to the measurement invalidates the results. Apply it to both arms and repeat the baseline.
- Drive the built app headlessly through the test driver. Answer choosers through the harness. Never show or focus a window. Use scripted providers, never live accounts. Every iteration must prove the action completed correctly. Timing hooks stay inert unless enabled.

For initial load, use `--scenario launch` and `launch.welcomeReady` for process start through window readiness, commands and Welcome content. Separate a new install (`--fixture fresh`), the first launch after an update (`--fixture small --cold`), the next (`--second`) and everyday launches (default warm). Measure subsequent `open` and `edit` to catch work moved into the first interaction. Include the static report. An unshown window's ready-to-show signal is the headless proxy for showing it.

## 3. Precommit, baseline and plan

Before looking at numbers, write down the target metric, the smallest worthwhile improvement, the predicate, every guard, acceptable trade-offs, fixtures, iterations, warm-ups and cache state. Prefer exact counts and sizes for work eliminated. Use median durations for time a person waits. Require a reproducible change in counts or sizes. For durations require the largest of 5%, twice the measured same-build drift and the comparison's noise band. Never use a short run's maximum or p95 as a headline.

Use one harness for both builds. For example, from the working checkout after committing the scenario, with dependencies installed in this checkout:

```sh
run=.tmp/optimize/launch
mkdir -p "$run"
git worktree add --detach "$run/base" HEAD
(cd "$run/base" && npm ci && npm run build)
npm run perf:static -- --app "$run/base" --json "$run/static-before.json"
for n in 1 2
do
  npm run perf:run -- --app "$run/base" --scenario launch --fixture small --iterations 11 --out "$run/before-$n.json" || break
done
npm run perf:compare -- "$run/before-1.json" "$run/before-2.json"
```

Confirm the build stamp matches the intended SHA. A stale, dirty or mixed build is unusable. Compare two runs of the same build to estimate noise. Read the longest spans and counter deltas (`dc`) in the NDJSON traces. Profile separately if necessary. Plan hypotheses in descending order of measured cost, each with a mechanism, a disproof and a risk. Get a second read-only planning pass from a Codex subagent or Claude Code's `codex` skill when available. Verify the leads against the code.

## 4. Test one hypothesis at a time

1. Record the mechanism, predicted metric and risk. Make and commit the smallest change that tests it. Run `npm run build`.
2. Repeat the baseline protocol against the last retained build. Check predicates and guards before the target. Look for costs pushed into the next action or into the background.
3. Confirm a promising result with a repeat for counts or an interleaved comparison for durations. Keep only repeatable wins that respect the guarantees below. Back out a failed experiment by reverting your own isolated change. Never erase a user's work.
4. Add regression coverage and run the tests for the files the change reaches. Log the measured reason for each decision. Profile the new bottleneck. Stop when credible leads are exhausted or the remaining time is needed for measurement, review and checks.

## 5. Measure the final trees

Keep benchmark changes separate from the focused production commit. For a deliberate bundle change, rebuild and refresh `npm run perf:static -- --update-baseline` before the final commit. Build from the final clean commit. Use fresh measurements for the pull request. Never select a result from the hypothesis loop.

```sh
npm run build
npm run perf:static -- --json "$run/static-after.json"
npm run perf:run -- --against "$run/base" --scenario launch --fixture small --iterations 11 --out "$run/warm"
npm run perf:compare -- --target launch.welcomeReady "$run/warm" --markdown
```

`--against` runs baseline, candidate, candidate, baseline, baseline, candidate in order. Use a new output directory for each protocol. The report selects the pair with the median percentage improvement for each fixture and keeps its other metrics together. All three pairs must beat the declared threshold to claim a duration win. Show each pair's change. If another job interfered, log the reason and repeat the entire sequence. Never trim individual samples. For a two-file comparison use `npm run perf:compare -- before.json after.json --markdown`. Keep memory runs separate from timing runs.

## 6. Review

Get an independent read-only review of the diff against the starting commit and the table, using a Codex subagent or the `codex` review skill when available. Look for a weakened guarantee, an easier benchmark, and real workloads the fixture misses. Evaluate each finding and fix real problems. Rebuild and repeat phase 5 after a change to what ships.

## 7. Verify

Follow the repository's current checks. When `spotexec supported` prints `true`, run `sx test <paths>`, `sx typecheck` and `npm run test:changed -- --sx`. Retry a spotexec infrastructure failure (exit 125) once. If unavailable use the local equivalents. If changed-test selection exits 3, run related tests for the changed source files instead. Never run the full suite, invoke stabilization, or watch GitHub checks. Run the relevant headless e2e against the build locally. Never weaken assertions. Check the diff and prove unrelated failures on the baseline.

## 8. Pull request

Fetch again. If upstream changes affect this work, update the branch and remeasure the affected builds. When requested, push the topic branch and open one pull request against `develop`. No attribution. Explain the cause and fix in plain language. Include the before, after and improvement table per fixture, predicate, guards (including regressions), three pair results, machine, protocol, exact SHAs, reproduction commands, hypothesis log, tests, trade-offs and what remains unmeasured. Use collapsible details for long tables. Report timings for this machine only. Show values inside the noise band without a percentage. Link any relevant issue.

## 9. Report

Return the comparison, decisions, verification and PR link or local branch. If nothing improved, remove only your experiments and report the evidence. An independently useful new benchmark or a requested framework update can stand alone, clearly labeled. Report an actual blocker with its cause and what remains. End the run with `OPTIMIZE_COMPLETE` or `OPTIMIZE_BLOCKED`.

## Guarantees

- Preserve crash recovery and atomic saves. Test interruption at any changed write boundary. Keep the project lock, write fence, path containment, outside-edit detection and one HMR publication per save.
- Verify every pack before use. Preserve settings, consent and credential handling. Never trigger a keychain prompt in automation.
- Main remains authoritative. Keep `applyOperations` pure. Give any cache a testable invalidation rule.
- Keep generated files and exported sites byte-identical unless the task explicitly changes them. Keep instrumentation out of exported source. Follow the pre-release rules in the repository.

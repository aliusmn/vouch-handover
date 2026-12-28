---
name: tdd
description: Implement one step of docs/PLAN.md with TDD, stopping for approval.
disable-model-invocation: true
---

# TDD step $ARGUMENTS

Work on step $ARGUMENTS of docs/PLAN.md and nothing else.
Follow AGENTS.md and docs/SPEC.md. If the plan conflicts with the spec
or the code, stop and say so before writing anything.

## 1. Red
- Restate the goal, files, and test cases of this step in a few lines.
- Write tests only, covering every case in the plan.
- Run them and show that they fail because the feature is missing.
- STOP. Wait for the user to approve the tests.

## 2. Green
- Write the simplest implementation that passes.
- Do not change approved tests or touch unrelated files.
- Run `npm run check` and show the output.
- STOP. Wait for the user to ask for the review.

## 3. Review
- Check the diff against docs/SPEC.md and AGENTS.md: missing requirements,
  duplication, untested edge cases, values hard-coded from data/.
- Report only findings that matter. Fix them after the user agrees.
- Mark the step as done in docs/PLAN.md and suggest a commit message.
- Do not commit.
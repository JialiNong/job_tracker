---
name: change-review-loop
description: >-
  How to review a code change in this repo, scaled to its tier (see the
  job-scraper skill's Change tiers): Trivial gets no review, Normal and
  Layout get one change-reviewer round, Sensitive gets change-reviewer +
  security-reviewer for at most 2 rounds. Use after implementing code;
  skip for questions, docs-only, and commit/push with no new code.
---

# Change review loop

The **parent** (this conversation) is the coding agent. Reviewers run in a **fresh context** that sees the user request, the file list and the diff, not the implementer's rationale. Reviewer prompts: `.agents/reviewers/` (symlinked to `.claude/agents/` and `.cursor/agents/`).

## Pick the tier first

Use the **Change tiers** table in [job-scraper](../job-scraper/SKILL.md). Pick the highest tier any part of the diff hits.

| Tier | Review |
|------|--------|
| Trivial | **None.** Do not spawn reviewers. |
| Normal | One `change-reviewer` round. |
| Layout | One `change-reviewer` round only if the overlay / sheet / drawer structure changed; else none. |
| Sensitive | `change-reviewer` + `security-reviewer` in parallel, at most 2 rounds. |

Also skip review when: no files changed, docs-only, the user said "no review", commit / push with no new code, or you are already a reviewer.

If unsure between two tiers, pick the higher one. Do not invent a tier above Sensitive.

## Prompting a reviewer

Give each reviewer: the user's request in 1–2 sentences, the tier, the changed files, and "review the uncommitted diff; if clean, review branch vs main". Do **not** explain why you wrote it that way.

Claude Code: Agent tool with `subagent_type` `change-reviewer` / `security-reviewer`. Cursor: the same names as `subagent_type`.

## Triage (parent decides)

| Bucket | Meaning | Action |
|--------|---------|--------|
| **Must-fix** | Correctness bug, exploitable security issue, broken neighbour, new logic with no test, edited file past ~700 lines | Fix in this turn |
| **Should-fix** | Real but not blocking | List for the user; do not implement unless tiny and obviously right |
| **Skip** | Taste, speculative, out of scope, pre-existing and untouched | Drop |

Normal / Layout: one round, then stop, even if you fixed Must-fix items.

Sensitive: if round 1 has a Must-fix, fix it and run both reviewers once more on the new diff. After round 2, fix any remaining Must-fix once and stop.

## Report

In the user's language: the tier, rounds run, Must-fix (what changed, or "none"), Should-fix (left for later). Mention Skip only if something surprising was dismissed.

# Three-Agent Claude Projects — Setup Guide
## Planning · Engineering · QA for Stocker

---

## Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                    SPRINT LIFECYCLE                             │
│                                                                 │
│  PLANNING PROJECT          ENGINEERING PROJECT   QA PROJECT     │
│  ─────────────────         ───────────────────   ──────────     │
│  "Build feature X"    →    Sprint contract   →   Review code    │
│  Write sprint contract     Read LEARNINGS.md     Adversarial    │
│  Flag known risks          Self-check ACs        QA gate        │
│       │                          │                    │         │
│       └──────── LEARNINGS.md ────┴────────────────────┘         │
│                  (all three read it, all three write it)        │
│                                                                 │
│  GIT HOOKS                                                      │
│  ──────────                                                     │
│  pre-commit   → surfaces LEARNINGS.md patterns for staged files │
│  post-commit  → generates a learning prompt to paste in Claude  │
│  pre-push     → full QA gate before main/master                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## One-Time Setup

### 1. Create the three Claude.ai Projects

Go to [claude.ai](https://claude.ai) → Projects → New Project

| Project Name | System Prompt Source |
|---|---|
| `Stocker — Planning` | Copy from `PLANNING-PROJECT.md` (the block inside the code fence) |
| `Stocker — Engineering` | Copy from `ENGINEERING-PROJECT.md` |
| `Stocker — QA` | Copy from `QA-PROJECT.md` |

### 2. Upload knowledge files to each project

**Stocker — Planning:**
- `MASTER.md`
- `LEARNINGS.md`
- Current phase doc (e.g. `PHASE-1-foundation.md`)

**Stocker — Engineering:**
- `LEARNINGS.md`
- Current phase doc
- Current sprint contract (from `sprints/` once one exists)

**Stocker — QA:**
- `LEARNINGS.md`
- Current phase doc
- Current sprint contract

> **Important:** LEARNINGS.md is the most important shared knowledge file.
> When you add a new entry to LEARNINGS.md, re-upload it to all three projects.

### 3. Install git hooks

```bash
cd stocker-app
bash git-hooks/install-hooks.sh
```

This installs `pre-commit`, `post-commit`, and `pre-push` hooks.

### 4. Create the sprints directory

```bash
mkdir -p stocker-app/sprints
```

Sprint contracts live here as `SPRINT-{YYYYMMDD}-{feature}.md`.

---

## Daily Workflow

### Starting a new feature

1. Open **Stocker — Planning**
2. Describe what you want to build
3. Get a sprint contract back
4. Save it as `sprints/SPRINT-{date}-{feature}.md`
5. Upload the sprint contract to **Stocker — Engineering** and **Stocker — QA**

### Building the feature

1. Open **Stocker — Engineering**
2. Tell it: "Here is the sprint contract. Implement it."
3. The agent will confirm it read LEARNINGS.md and ask any blocking questions
4. Build the feature with the agent's help
5. Before committing, ask: "Self-check against the sprint contract and LEARNINGS.md"

### Committing

Git hooks run automatically:

- **pre-commit** — shows relevant LEARNINGS.md warnings for changed files
  - Blockers stop the commit (global variables, missing threshold checks, etc.)
  - Warnings are informational
- **post-commit** — writes `.learning-prompt.md` to the project root
  - Open it, copy the prompt section, paste into Engineering or QA
  - Get a LEARNINGS.md update suggestion from Claude

### QA Review

1. Open **Stocker — QA**
2. Paste the code or diff and the sprint contract reference
3. The agent runs 4 layers: AC check → LEARNINGS.md check → adversarial scenarios → edge cases
4. You get a finding list + a QA gate decision (PASS / CONDITIONAL / BLOCKED)
5. Fix any blockers, re-run QA
6. When QA gate passes: mark the sprint contract as CLOSED

### Closing a sprint

1. Add `Status: CLOSED` and `QA GATE PASSED — {date}` to the sprint contract file
2. Apply any LEARNINGS.md proposals from Engineering or QA
3. Re-upload LEARNINGS.md to all three projects
4. Commit the updated LEARNINGS.md

---

## The Learning Loop

```
Feature built
     │
     ▼
pre-commit: LEARNINGS.md patterns checked for staged files
     │
     ▼
Commit succeeds
     │
     ▼
post-commit: .learning-prompt.md generated
     │
     ▼
Paste prompt into Engineering/QA Project
     │
     ▼
Claude suggests LEARNINGS.md additions
     │
     ▼
Human reviews suggestions, adds entries
     │
     ▼
Re-upload LEARNINGS.md to all three projects
     │
     ▼
Next sprint starts with richer context ──────────────┐
     │                                               │
     └───────────────────────────────────────────────┘
```

---

## LEARNINGS.md Update Rules

- **Add** an entry for every QA blocker that makes it into code review
- **Add** an entry for every bug found post-commit that wasn't caught by QA
- **Add** an entry when a planning assumption turns out wrong mid-build
- **Mark resolved** (✅) when a category of bug hasn't occurred in 2+ sprints
- **Never delete** entries — patterns recur months later

Current format: `L-{number} — {title}` with Category / Status / Added / Source

---

## When to Swap Knowledge Files

| Event | Action |
|---|---|
| Starting a new sprint | Upload new sprint contract to Engineering + QA |
| Phase completed | Upload new phase doc, remove old one (or keep both) |
| New LEARNINGS.md entry added | Re-upload LEARNINGS.md to all three projects |
| Major architecture change | Update MASTER.md, re-upload to Planning |

---

## Quick Reference

| I want to... | Use this project |
|---|---|
| Plan a new feature | Stocker — Planning |
| Write a sprint contract | Stocker — Planning |
| Estimate complexity | Stocker — Planning |
| Implement a feature | Stocker — Engineering |
| Review existing code | Stocker — Engineering |
| Debug a cron issue | Stocker — Engineering |
| Review code before merging | Stocker — QA |
| Generate test scenarios | Stocker — QA |
| Get adversarial edge cases | Stocker — QA |
| Post-sprint retrospective | Stocker — QA |

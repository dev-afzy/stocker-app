#!/bin/bash
# ============================================================
# post-commit — Stocker Learning Capture Hook
# Generates a LEARNING-PROMPT.md after each commit.
# Paste its contents into the Engineering or QA Claude Project
# to get a suggested LEARNINGS.md update.
# Install: cp post-commit .git/hooks/post-commit && chmod +x .git/hooks/post-commit
# ============================================================

CYAN='\033[0;36m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BOLD='\033[1m'
RESET='\033[0m'

PROMPT_FILE=".learning-prompt.md"
COMMIT_HASH=$(git rev-parse --short HEAD)
COMMIT_MSG=$(git log -1 --pretty=%B)
CHANGED_FILES=$(git diff-tree --no-commit-id -r --name-only HEAD)
BRANCH=$(git branch --show-current)
TIMESTAMP=$(date '+%Y-%m-%d %H:%M')

# ── Determine if this commit is likely significant ─────────────────
# (Skip learning prompt for trivial commits like version bumps, docs)
SIGNIFICANT=0

if echo "$COMMIT_MSG" | grep -qiE "fix|bug|error|fail|broken|wrong|issue|mistake|refactor"; then
  SIGNIFICANT=1
fi

if echo "$CHANGED_FILES" | grep -qiE "cron|agent|synthesis|postMortem|backtest|learning|weekly"; then
  SIGNIFICANT=1
fi

if echo "$COMMIT_MSG" | grep -qiE "^docs:|^chore:|^style:|^bump|version"; then
  SIGNIFICANT=0
fi

# ── Always generate the prompt, but flag if it's worth acting on ──
cat > "$PROMPT_FILE" << PROMPT_EOF
# Learning Capture — Commit ${COMMIT_HASH}
Generated: ${TIMESTAMP}
Branch: ${BRANCH}

---

## Commit Summary
**Message:** ${COMMIT_MSG}

**Changed files:**
$(echo "$CHANGED_FILES" | sed 's/^/- /')

---

## Paste This Into Your Engineering or QA Claude Project

---

I just committed the following change to the Stocker codebase.

**Commit:** \`${COMMIT_HASH}\`
**Message:** ${COMMIT_MSG}
**Files changed:**
$(echo "$CHANGED_FILES" | sed 's/^/- /')

Please review this commit in context of:
1. The current sprint contract (in project knowledge)
2. Existing LEARNINGS.md entries

Then answer:

**Q1 — Does this commit fix or address a known LEARNINGS.md pattern?**
If yes: which entry (L-XXX), and should it be marked ✅ RESOLVED?

**Q2 — Does this commit introduce a new pattern that LEARNINGS.md should capture?**
If yes: provide a new entry in the standard format:
\`\`\`
### L-{N} — {short title}
**Category:** [category]
**Status:** ACTIVE
**Added:** ${TIMESTAMP} | **Source:** Engineering

**What went wrong:**
[Description]

**Correct approach:**
[The rule]

**Trigger:**
[When to re-read this]
\`\`\`

**Q3 — Any QA concerns with this commit that should be reviewed before the next sprint?**
If yes: provide a finding in the standard format (Severity + Description + Suggested fix).

---
PROMPT_EOF

# ── Print notification ─────────────────────────────────────────────
echo ""
echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo -e "${CYAN}${BOLD}  Stocker Post-Commit — Learning Capture${RESET}"
echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo ""

if [ $SIGNIFICANT -eq 1 ]; then
  echo -e "${YELLOW}${BOLD}  📚 This commit looks significant.${RESET}"
  echo -e "${YELLOW}  A learning prompt was written to: ${BOLD}.learning-prompt.md${RESET}"
  echo ""
  echo -e "  ${BOLD}To capture learnings:${RESET}"
  echo -e "  1. Open .learning-prompt.md"
  echo -e "  2. Copy the section below 'Paste This Into Your...'"
  echo -e "  3. Paste into your Engineering or QA Claude Project"
  echo -e "  4. Apply any LEARNINGS.md suggestions it returns"
else
  echo -e "${GREEN}  ✓ Routine commit — learning prompt saved to .learning-prompt.md${RESET}"
  echo -e "${GREEN}  (Not flagged as significant — no action needed unless you want to.)${RESET}"
fi

echo ""
echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo ""

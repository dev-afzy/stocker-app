#!/bin/bash
# ============================================================
# pre-commit — Stocker LEARNINGS.md Guard
# Surfaces relevant LEARNINGS.md warnings before every commit.
# Install: cp pre-commit .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit
# ============================================================

RED='\033[0;31m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
GREEN='\033[0;32m'
BOLD='\033[1m'
RESET='\033[0m'

LEARNINGS_FILE="LEARNINGS.md"
STAGED_FILES=$(git diff --cached --name-only)

if [ -z "$STAGED_FILES" ]; then
  exit 0
fi

echo ""
echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo -e "${CYAN}${BOLD}  Stocker Pre-Commit — LEARNINGS.md Check${RESET}"
echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo ""

WARNINGS=0
BLOCKERS=0

# ── Helper: print a warning ───────────────────────────────────────
warn() {
  echo -e "${YELLOW}⚠  $1${RESET}"
  echo -e "   ${YELLOW}→ LEARNINGS.md: $2${RESET}"
  echo ""
  WARNINGS=$((WARNINGS + 1))
}

block() {
  echo -e "${RED}✖  BLOCKER: $1${RESET}"
  echo -e "   ${RED}→ LEARNINGS.md: $2${RESET}"
  echo ""
  BLOCKERS=$((BLOCKERS + 1))
}

# ── Check each staged file against known risk patterns ────────────

for FILE in $STAGED_FILES; do

  # ── CRON files ──────────────────────────────────────────────────
  if echo "$FILE" | grep -qiE "cron|agentRunner|dailyRunner"; then
    # Check for global variables
    if git diff --cached "$FILE" | grep -q "global\._"; then
      block "$FILE uses global._ variables" "L-001: Use DailyRunState (MongoDB) for inter-job state — never globals."
    fi

    # Check for withLock pattern
    if git diff --cached "$FILE" | grep -q "cron.schedule" && \
       ! git diff --cached "$FILE" | grep -q "withLock"; then
      warn "$FILE adds a cron.schedule() without withLock" "L-004: Every cron job must be wrapped in withLock(name, fn)."
    fi

    # Check idempotency
    if git diff --cached "$FILE" | grep -q "cron.schedule" && \
       ! git diff --cached "$FILE" | grep -q "DailyRunState\|todayKey\|findOne"; then
      warn "$FILE adds a cron job — is it idempotent?" "L-005: Every cron job should check if it already ran today before executing."
    fi
  fi

  # ── Order / aggregation files ────────────────────────────────────
  if echo "$FILE" | grep -qiE "order|route|aggregate|analytics|dashboard"; then
    # Check for isHistorical filter in aggregations
    if git diff --cached "$FILE" | grep -q '\$match\|\$group\|\.find(' && \
       ! git diff --cached "$FILE" | grep -q "isHistorical"; then
      warn "$FILE has a query that may be missing isHistorical filter" "L-006: All order queries must filter by isHistorical: false (live) or isHistorical: true (backtest). Never mix."
    fi
  fi

  # ── Backtest files ───────────────────────────────────────────────
  if echo "$FILE" | grep -qiE "backtest|historical"; then
    if ! git diff --cached "$FILE" | grep -q "survivorship\|haircut\|isHistorical"; then
      warn "$FILE is backtest-related — verify survivorship bias caveat is attached" "L-012: Apply 40% haircut to all backtest metrics. Attach generateSurvivorshipNote() to all backtest output."
    fi
  fi

  # ── Agent / learning system files ────────────────────────────────
  if echo "$FILE" | grep -qiE "weeklyReview|learningSystem|agent\.js"; then
    if git diff --cached "$FILE" | grep -qiE "status.*ELIMINATED\|PROBATION\|strategyHistory\|strategy\.description"; then
      if ! git diff --cached "$FILE" | grep -q "totalTrades"; then
        block "$FILE modifies agent status or strategy without checking totalTrades" "L-013: Hard floors — rewrite: 25 trades, probation: 40 trades, elimination: 60 trades. Must be enforced in code."
      fi
    fi
  fi

  # ── Post-mortem prompt files ─────────────────────────────────────
  if echo "$FILE" | grep -qiE "postMortem|postmortem"; then
    if git diff --cached "$FILE" | grep -q "buildPostMortemSystemPrompt\|senior trading analyst"; then
      warn "$FILE modifies the post-mortem system prompt" "L-002: The prompt must frame Opus as a skeptical external auditor, not the agent reflecting on itself. Do not revert to 'senior trading analyst' framing."
    fi
  fi

  # ── Strategy params access ────────────────────────────────────────
  if echo "$FILE" | grep -qiE "\.js$|\.ts$"; then
    if git diff --cached "$FILE" | grep -q "strategy\.params\." && \
       ! git diff --cached "$FILE" | grep -q "strategy\.params\.get\|strategy\.params\.set"; then
      warn "$FILE accesses strategy.params as a plain object" "L-011: strategy.params is a Mongoose Map. Use .get('key') and .set('key', value) — not dot notation."
    fi
  fi

  # ── learningNotes access ──────────────────────────────────────────
  if echo "$FILE" | grep -qiE "\.js$|\.ts$"; then
    if git diff --cached "$FILE" | grep -q "learningNotes" && \
       ! git diff --cached "$FILE" | grep -qE "learningNotes \|\| \[\]|learningNotes\?\."; then
      warn "$FILE accesses learningNotes without null fallback" "L-010: Always use agent.strategy.learningNotes || [] — field may be undefined on older documents."
    fi
  fi

  # ── Synthesis review prompt ───────────────────────────────────────
  if echo "$FILE" | grep -qiE "synthesisReview|buildReview"; then
    if ! git diff --cached "$FILE" | grep -q "approvalCriteria\|sprint contract\|SPRINT CONTRACT"; then
      warn "$FILE modifies the synthesis review prompt" "L-003: Review prompt must consume approvalCriteria from DailyRunState (the sprint contract written at 09:30)."
    fi
  fi

done

# ── Summary ────────────────────────────────────────────────────────
echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"

if [ $BLOCKERS -gt 0 ]; then
  echo -e "${RED}${BOLD}  ✖ COMMIT BLOCKED — $BLOCKERS blocker(s) found${RESET}"
  echo -e "${RED}  Fix the issues above or use git commit --no-verify to override.${RESET}"
  echo -e "${RED}  (Using --no-verify means you own this failure if it ships.)${RESET}"
  echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
  echo ""
  exit 1
fi

if [ $WARNINGS -gt 0 ]; then
  echo -e "${YELLOW}${BOLD}  ⚠ $WARNINGS warning(s) — review before committing${RESET}"
  echo -e "${YELLOW}  These are not blockers but check LEARNINGS.md entries listed above.${RESET}"
else
  echo -e "${GREEN}${BOLD}  ✓ No LEARNINGS.md risk patterns detected${RESET}"
fi

echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo ""
exit 0

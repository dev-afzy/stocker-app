#!/bin/bash
# ============================================================
# pre-push — Stocker QA Gate
# Runs a full QA gate checklist before pushing to main/master.
# Pushes to feature branches pass through with warnings only.
# Install: cp pre-push .git/hooks/pre-push && chmod +x .git/hooks/pre-push
# ============================================================

RED='\033[0;31m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
GREEN='\033[0;32m'
BOLD='\033[1m'
RESET='\033[0m'

REMOTE="$1"
CURRENT_BRANCH=$(git branch --show-current)
PROTECTED_BRANCHES="main master production"
IS_PROTECTED=0

for BRANCH in $PROTECTED_BRANCHES; do
  if [ "$CURRENT_BRANCH" = "$BRANCH" ]; then
    IS_PROTECTED=1
    break
  fi
done

echo ""
echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo -e "${CYAN}${BOLD}  Stocker Pre-Push QA Gate${RESET}"
echo -e "${CYAN}${BOLD}  Branch: ${CURRENT_BRANCH} → ${REMOTE}${RESET}"
echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo ""

FAILURES=0
WARNINGS=0

fail() {
  echo -e "${RED}  ✖ FAIL: $1${RESET}"
  FAILURES=$((FAILURES + 1))
}

warn() {
  echo -e "${YELLOW}  ⚠ WARN: $1${RESET}"
  WARNINGS=$((WARNINGS + 1))
}

pass() {
  echo -e "${GREEN}  ✓ $1${RESET}"
}

info() {
  echo -e "     ${CYAN}$1${RESET}"
}

# ── Section 1: Critical File Checks ───────────────────────────────
echo -e "${BOLD}[1/5] Critical File Checks${RESET}"

# LEARNINGS.md must exist
if [ ! -f "LEARNINGS.md" ]; then
  fail "LEARNINGS.md is missing from the repository root"
  info "This file is required by all three Claude Projects. Create it before pushing."
else
  pass "LEARNINGS.md exists"
fi

# .env must not be staged (extra safety net)
if git log --name-only -1 | grep -q "\.env$"; then
  fail ".env file found in last commit — do not commit secrets"
fi

# Check for hardcoded API keys in changed files
if git diff HEAD~1 HEAD --name-only 2>/dev/null | xargs grep -l "sk-ant-\|AKIA\|mongodb+srv" 2>/dev/null | grep -v ".env"; then
  fail "Possible hardcoded credentials found in committed files"
else
  pass "No hardcoded credentials detected"
fi

echo ""

# ── Section 2: Architecture Pattern Checks ────────────────────────
echo -e "${BOLD}[2/5] Architecture Pattern Checks (L-001 to L-013)${RESET}"

# L-001: No global variables in cron files
GLOBAL_VIOLATIONS=$(find src/cron src/agents -name "*.js" 2>/dev/null | xargs grep -l "global\._" 2>/dev/null)
if [ -n "$GLOBAL_VIOLATIONS" ]; then
  fail "global._ variables found in: $GLOBAL_VIOLATIONS (L-001)"
  info "Replace with DailyRunState MongoDB persistence."
else
  pass "No global._ state variables in cron/agent files (L-001)"
fi

# L-004: withLock on all cron.schedule calls
CRON_WITHOUT_LOCK=$(find src/cron -name "*.js" 2>/dev/null | xargs grep -l "cron.schedule" 2>/dev/null | \
  xargs -I {} sh -c 'grep -c "withLock" {} | grep -q "^0$" && echo {}' 2>/dev/null)
if [ -n "$CRON_WITHOUT_LOCK" ]; then
  fail "cron.schedule() without withLock in: $CRON_WITHOUT_LOCK (L-004)"
else
  pass "All cron files with cron.schedule use withLock (L-004)"
fi

# L-006: isHistorical filter in aggregations
AGG_FILES=$(find src/routes src/models -name "*.js" 2>/dev/null | xargs grep -l '\$match\|\$group\|\.aggregate' 2>/dev/null)
for FILE in $AGG_FILES; do
  if grep -q '\$match\|\$group\|\.aggregate' "$FILE" && ! grep -q "isHistorical" "$FILE"; then
    warn "$FILE has aggregation without isHistorical filter (L-006)"
  fi
done

# L-013: Learning thresholds hardcoded correctly
if find src -name "weeklyReview.js" 2>/dev/null | xargs grep -q "totalTrades.*25\|totalTrades.*40\|totalTrades.*60" 2>/dev/null; then
  pass "Learning threshold floors present in weeklyReview.js (L-013)"
else
  warn "Learning threshold floors (25/40/60) not found in weeklyReview.js — verify they exist (L-013)"
fi

echo ""

# ── Section 3: Claude API Safety Checks ──────────────────────────
echo -e "${BOLD}[3/5] Claude API Safety Checks${RESET}"

# Correct model tiers
if find src -name "*.js" 2>/dev/null | xargs grep -l "claude-opus" 2>/dev/null | xargs grep -l "sub.agent\|subAgent\|runSubAgent" 2>/dev/null | grep -v "synthesisAgent\|postMortem\|weeklyReview"; then
  warn "Opus model may be used for sub-agents — sub-agents should use Sonnet (cost impact)"
else
  pass "Model tier assignments look correct"
fi

# parseJSON usage — should not be bare JSON.parse
BARE_PARSE=$(find src/agents -name "*.js" 2>/dev/null | xargs grep -n "JSON\.parse" 2>/dev/null | grep -v "parseJSON\|// " | grep "response\|text\|content")
if [ -n "$BARE_PARSE" ]; then
  warn "Bare JSON.parse on Claude response found — use parseJSON() wrapper to handle markdown fences"
  info "$BARE_PARSE"
else
  pass "No bare JSON.parse on Claude responses"
fi

echo ""

# ── Section 4: Sprint Contract Check (protected branches only) ────
echo -e "${BOLD}[4/5] Sprint Contract Check${RESET}"

if [ $IS_PROTECTED -eq 1 ]; then
  SPRINT_DIR="sprints"
  if [ -d "$SPRINT_DIR" ]; then
    LATEST_SPRINT=$(ls "$SPRINT_DIR"/*.md 2>/dev/null | sort -r | head -1)
    if [ -n "$LATEST_SPRINT" ]; then
      # Check if sprint is marked CLOSED
      if grep -q "Status:.*CLOSED\|QA GATE PASSED" "$LATEST_SPRINT" 2>/dev/null; then
        pass "Latest sprint contract is closed/QA passed: $(basename $LATEST_SPRINT)"
      else
        warn "Latest sprint contract is not closed: $(basename $LATEST_SPRINT)"
        info "Pushing to protected branch with an open sprint contract."
        info "Confirm QA gate passed before pushing."
      fi
    else
      warn "No sprint contracts found in sprints/ directory"
      info "Sprint contracts ensure Planning → Engineering → QA flow is documented."
    fi
  else
    warn "No sprints/ directory found — sprint contracts are not being tracked"
  fi
else
  info "Feature branch — sprint contract check skipped (runs on protected branches only)"
fi

echo ""

# ── Section 5: LEARNINGS.md Freshness Check ────────────────────────
echo -e "${BOLD}[5/5] LEARNINGS.md Freshness Check${RESET}"

if [ -f "LEARNINGS.md" ]; then
  # Check if LEARNINGS.md was modified in recent commits
  LEARNINGS_LAST_COMMIT=$(git log -1 --format="%ar" -- LEARNINGS.md 2>/dev/null)
  COMMIT_COUNT_SINCE=$(git rev-list --count HEAD...$(git log -1 --format="%H" -- LEARNINGS.md) 2>/dev/null)

  if [ -n "$COMMIT_COUNT_SINCE" ] && [ "$COMMIT_COUNT_SINCE" -gt 5 ]; then
    warn "LEARNINGS.md hasn't been updated in $COMMIT_COUNT_SINCE commits (last: $LEARNINGS_LAST_COMMIT)"
    info "After any bug fix or QA finding, check if LEARNINGS.md needs a new entry."
  else
    pass "LEARNINGS.md updated recently ($LEARNINGS_LAST_COMMIT)"
  fi

  # Count entries
  ENTRY_COUNT=$(grep -c "^### L-" LEARNINGS.md 2>/dev/null || echo 0)
  info "Current entries: $ENTRY_COUNT"
fi

# ── Final Summary ──────────────────────────────────────────────────
echo ""
echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"

if [ $FAILURES -gt 0 ]; then
  echo -e "${RED}${BOLD}  ✖ PUSH BLOCKED — $FAILURES failure(s), $WARNINGS warning(s)${RESET}"
  echo -e "${RED}  Fix the failures above before pushing to ${CURRENT_BRANCH}.${RESET}"
  echo -e "${RED}  To bypass: git push --no-verify  (use only if you have a reason)${RESET}"
  echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
  echo ""
  exit 1
fi

if [ $WARNINGS -gt 0 ]; then
  echo -e "${YELLOW}${BOLD}  ⚠ Pushing with $WARNINGS warning(s) — review above${RESET}"
else
  echo -e "${GREEN}${BOLD}  ✓ All checks passed — push cleared${RESET}"
fi

echo -e "${CYAN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo ""
exit 0

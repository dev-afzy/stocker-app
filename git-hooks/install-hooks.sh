#!/bin/bash
# ============================================================
# install-hooks.sh
# Run once from the stocker-app root to install all git hooks.
# Usage: bash git-hooks/install-hooks.sh
# ============================================================

CYAN='\033[0;36m'
GREEN='\033[0;32m'
BOLD='\033[1m'
RESET='\033[0m'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GIT_HOOKS_DIR=".git/hooks"

echo ""
echo -e "${CYAN}${BOLD}Installing Stocker git hooks...${RESET}"
echo ""

if [ ! -d "$GIT_HOOKS_DIR" ]; then
  echo "Error: .git/hooks not found. Run this from the repository root."
  exit 1
fi

for HOOK in pre-commit post-commit pre-push; do
  SRC="$SCRIPT_DIR/$HOOK"
  DEST="$GIT_HOOKS_DIR/$HOOK"

  if [ -f "$DEST" ] && [ ! -L "$DEST" ]; then
    echo -e "  Backing up existing $HOOK → $HOOK.backup"
    cp "$DEST" "$DEST.backup"
  fi

  cp "$SRC" "$DEST"
  chmod +x "$DEST"
  echo -e "${GREEN}  ✓ $HOOK installed${RESET}"
done

# Add .learning-prompt.md to .gitignore if not already there
if [ -f ".gitignore" ]; then
  if ! grep -q ".learning-prompt.md" .gitignore; then
    echo ".learning-prompt.md" >> .gitignore
    echo -e "${GREEN}  ✓ .learning-prompt.md added to .gitignore${RESET}"
  fi
fi

# Create sprints/ directory if it doesn't exist
if [ ! -d "sprints" ]; then
  mkdir -p sprints
  touch sprints/.gitkeep
  echo -e "${GREEN}  ✓ sprints/ directory created${RESET}"
fi

echo ""
echo -e "${CYAN}${BOLD}All hooks installed.${RESET}"
echo ""
echo "  pre-commit  → checks LEARNINGS.md patterns on every commit"
echo "  post-commit → generates .learning-prompt.md for capture"
echo "  pre-push    → full QA gate before pushing to main/master"
echo ""

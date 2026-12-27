#!/usr/bin/env bash
# =============================================================================
# pre-commit — Run lint, tests & build before committing
# Install: cp scripts/pre-commit.sh .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit
# Or run: npm run hooks:install
# =============================================================================
set -euo pipefail

YELLOW='\033[0;33m'
GREEN='\033[0;32m'
RED='\033[0;31m'
NC='\033[0m'

echo -e "${YELLOW}[pre-commit] Running checks...${NC}"

# 1. Errores de código
echo -n "  → eslint... "
npm run check --silent && echo -e "${GREEN}OK${NC}" || {
  echo -e "${RED}FAIL${NC}"
  exit 1
}

# 2. Tests
echo -n "  → tests... "
npm test --silent >/dev/null 2>&1 && echo -e "${GREEN}OK${NC}" || {
  echo -e "${RED}FAIL — corre: npm test${NC}"
  exit 1
}

# 3. Build frontend (catches JSX/import errors)
echo -n "  → vite build... "
npm run build --silent 2>&1 | tail -3
DIST_FILE="dist/index.html"
[ -f "$DIST_FILE" ] && echo -e "${GREEN}OK${NC}" || {
  echo -e "${RED}FAIL — dist/index.html not found${NC}"
  exit 1
}

echo -e "${GREEN}[pre-commit] All checks passed ✓${NC}"

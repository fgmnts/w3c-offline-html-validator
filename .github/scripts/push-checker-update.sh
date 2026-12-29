#!/usr/bin/env bash
# Puts the update of $CHECKER on $BRANCH and opens or refreshes its pull request.
set -euo pipefail

if [ "$GITHUB_EVENT_NAME" = schedule ] && git fetch -q origin "$BRANCH" 2>/dev/null &&
  [ -n "$(gh pr list --base develop --head "$BRANCH" --state open --json number --jq '.[].number')" ] &&
  git show FETCH_HEAD:package.json | grep -qF "\"vnu-jar\": \"$CHECKER\""; then
  echo "::warning::The pull request for $CHECKER is still open, so its tests failed. Run this workflow by hand to try again."
  exit 0
fi

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git switch -qc "$BRANCH"
git add package.json package-lock.json CHANGELOG.md
git commit -qm "$TITLE"
git push -q --force origin "$BRANCH"

body="Made by the **Update checker** workflow, which tests this and then merges it into \`develop\` by itself. When a test fails, this stays open.

Release: https://github.com/validator/validator/releases"
number=$(gh pr list --base develop --head "$BRANCH" --state open --json number --jq '.[0].number // empty')
if [ -n "$number" ]; then
  gh api --silent -X PATCH "repos/{owner}/{repo}/pulls/$number" -f title="$TITLE" -f body="$body"
else
  gh pr create --base develop --head "$BRANCH" --title "$TITLE" --body "$body"
fi
echo "sha=$(git rev-parse HEAD)" >> "$GITHUB_OUTPUT"

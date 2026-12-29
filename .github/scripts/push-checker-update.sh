#!/usr/bin/env bash
# Puts the update of $CHECKER on $BRANCH, opens or refreshes its pull request to
# develop, and starts CI for it.
set -euo pipefail

# Also when that pull request was closed: then somebody did not want this version.
if [ "$GITHUB_EVENT_NAME" = schedule ] && git fetch -q origin "$BRANCH" 2>/dev/null &&
  git show FETCH_HEAD:package.json | grep -qF "\"vnu-jar\": \"$CHECKER\""; then
  echo "::notice::There already is a pull request for $CHECKER. Run this workflow by hand to make it again."
  exit 0
fi

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git switch -qc "$BRANCH"
git add package.json package-lock.json CHANGELOG.md
git commit -qm "$TITLE"
git push -q --force origin "$BRANCH"

body="**Before you merge:** open **Verify the checker** in the checks below and read its **Summary**. It says whether version $CHECKER is what the official project built, what changed, and what the check cannot tell. Nothing merges this by itself.

After merging, run the **Promote develop to main** workflow. Merging the pull request it opens publishes the new version."
number=$(gh pr list --base develop --head "$BRANCH" --state open --json number --jq '.[0].number // empty')
if [ -n "$number" ]; then
  gh api --silent -X PATCH "repos/{owner}/{repo}/pulls/$number" -f title="$TITLE" -f body="$body"
else
  gh pr create --base develop --head "$BRANCH" --title "$TITLE" --body "$body"
fi
# GitHub starts no checks for a pull request that a workflow opens.
gh workflow run ci.yml --ref "$BRANCH"

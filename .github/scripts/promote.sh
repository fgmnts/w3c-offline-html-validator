#!/usr/bin/env bash
# Opens or refreshes the pull request from develop to main.
# With DRY_RUN=1 it only prints what it would do.
set -euo pipefail

summary=${GITHUB_STEP_SUMMARY:-/dev/stdout}

if git diff --quiet origin/main...origin/develop; then
  echo "Nothing to promote: main already has everything from develop." >> "$summary"
  exit 0
fi

version=$(git show origin/develop:package.json | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).version')
if [ -n "$(git ls-remote --tags origin "refs/tags/v$version")" ]; then
  title="Promote develop to main"
  effect="Merging does **not** publish anything: version $version is already released. For a release, first raise the version in package.json on develop."
else
  title="Release $version: promote develop to main"
  effect="**Merging publishes version $version to the VS Code Marketplace**, once the Release workflow has tested and built it again."
fi
# One line per merged pull request or direct commit; a merge carries the title in its body.
changes=$(git log --first-parent --reverse --format='%s%x09%b%x1e' origin/main..origin/develop | node -e '
  const entries = require("fs").readFileSync(0, "utf8").split("\x1e").map((entry) => entry.trim()).filter(Boolean);
  for (const entry of entries) {
    const [subject, body = ""] = entry.split("\t");
    const number = /^Merge pull request (#\d+)/.exec(subject)?.[1];
    console.log(number ? `- ${body.split("\n")[0] || subject} (${number})` : `- ${subject}`);
  }')
body="$effect

Merge with a merge commit, so develop and main keep a shared history.

## Changes

$changes"

if [ -n "${DRY_RUN:-}" ]; then
  printf '%s\n\n%s\n' "$title" "$body"
  exit 0
fi

number=$(gh pr list --base main --head develop --state open --json number --jq '.[0].number // empty')
if [ -n "$number" ]; then
  gh api --silent -X PATCH "repos/{owner}/{repo}/pulls/$number" -f title="$title" -f body="$body"
else
  gh pr create --base main --head develop --title "$title" --body "$body"
fi
echo "Ready for review: $(gh pr view "${number:-develop}" --json url --jq .url)" >> "$summary"

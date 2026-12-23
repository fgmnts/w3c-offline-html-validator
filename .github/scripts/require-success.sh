#!/usr/bin/env bash
# Fails unless every job in this workflow run succeeded, apart from those that
# come after the tests and packages, such as the one that runs this.
# `needs` is not enough: jobs that never got a machine, which happens with macOS,
# do not count as failed there.
set -euo pipefail

jobs=$(gh api --paginate "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/jobs?filter=latest&per_page=100" \
  --jq '.jobs[] | "\(.status)\t\(.conclusion)\t\(.name)"')

bad=$(awk -F'\t' '$1 == "completed" && $2 != "success" { print $3 ": " $2 }' <<< "$jobs")
unfinished=$(awk -F'\t' '$1 != "completed" && $3 ~ /(^|\/ )(Test|Package) / { print $3 ": " $1 }' <<< "$jobs")

if [ -n "$bad" ]; then
  echo "::error::Not every job succeeded. Run the failed jobs again."
  echo "$bad"
  exit 1
fi
if [ -n "$unfinished" ]; then
  echo "::error::Some jobs have not finished."
  echo "$unfinished"
  exit 1
fi
echo "All jobs succeeded."

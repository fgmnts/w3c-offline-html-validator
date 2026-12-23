#!/usr/bin/env bash
# Runs the failed jobs of run $RUN_ID again, for as long as the only thing wrong
# is that jobs never got a machine. Stops at the first real failure.
set -euo pipefail

api="repos/$GITHUB_REPOSITORY/actions"
pause=${PAUSE:-120}
deadline=$((SECONDS + ${MAX_SECONDS:-18000}))

while [ $SECONDS -lt $deadline ]; do
  # GitHub not answering for a moment counts as not finished.
  if ! IFS=$'\t' read -r status conclusion attempt event workflow branch < <(gh api "$api/runs/$RUN_ID" \
    --jq '[.status, .conclusion // "none", .run_attempt, .event, .workflow_id, .head_branch] | @tsv') ||
    [ "$status" != completed ]; then
    sleep "$pause"
    continue
  fi
  if [ "$conclusion" != failure ]; then
    echo "Done: attempt $attempt ended as $conclusion."
    exit 0
  fi

  # Only the tests and packages say what is wrong; the jobs after them fail along.
  jobs=$(gh api --paginate "$api/runs/$RUN_ID/jobs?filter=latest&per_page=100" \
    --jq '.jobs[] | select(.name | test("(^|/ )(Test|Package) ")) | "\(.conclusion)\t\(if (.runner_name // "") == "" then "lost" else "ran" end)\t\(.name)"')
  lost=$(awk -F'\t' '$1 == "cancelled" && $2 == "lost" { print $3 }' <<< "$jobs")
  failed=$(awk -F'\t' '$1 != "success" && !($1 == "cancelled" && $2 == "lost") { print $3 ": " $1 }' <<< "$jobs")
  if [ -n "$failed" ] || [ -z "$lost" ]; then
    echo "Not retrying, this is a real failure. ${failed:-See the run.}"
    exit 0
  fi

  # Running an old run again would cancel the newer one of the same branch.
  newest=$(gh api --method GET "$api/workflows/$workflow/runs" -f branch="$branch" -f event="$event" -f per_page=1 \
    --jq '.workflow_runs[0].id')
  if [ "$newest" != "$RUN_ID" ]; then
    echo "Not retrying, there is a newer run for $branch."
    exit 0
  fi
  if [ "$event" = pull_request ] &&
    [ "$(gh pr list --repo "$GITHUB_REPOSITORY" --head "$branch" --state open --json number --jq length)" = 0 ]; then
    echo "Not retrying, the pull request is closed."
    exit 0
  fi

  echo "Attempt $attempt: no machine for" $(paste -sd, - <<< "$lost"). Trying again.
  gh run rerun "$RUN_ID" --repo "$GITHUB_REPOSITORY" --failed || echo "That did not work; trying again later."
  sleep "$pause"
done
echo "::warning::Still no machine. Run the failed jobs again by hand later."

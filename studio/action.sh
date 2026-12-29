#!/usr/bin/env bash
# Runs the scorecard for the GitHub Action. Inputs arrive as environment variables, so
# nothing a workflow passes in is ever treated as part of a command.
set -u
args=("${PLANNER_PATH:-.}")
[ -n "${PLANNER_STAFF:-}" ] && args+=(--staff "$PLANNER_STAFF")
[ "${PLANNER_ONLINE:-false}" = "true" ] && args+=(--online)
[ -n "${PLANNER_SITE:-}" ] && args+=(--site "$PLANNER_SITE")
out="${RUNNER_TEMP:-/tmp}/planner-scorecard.md"
status=0
node "${PLANNER_HOME:-.}/studio/all-cli.mjs" "${args[@]}" > "$out" || status=$?
[ -n "${GITHUB_STEP_SUMMARY:-}" ] && cat "$out" >> "$GITHUB_STEP_SUMMARY"
head -n 14 "$out"
if [ "$status" = 2 ]; then
  echo "The check could not run." >&2
  exit 2
fi
if [ "${PLANNER_FAIL_ON:-weak}" = "never" ]; then
  exit 0
fi
exit "$status"

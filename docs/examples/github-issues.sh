#!/bin/sh
# Connects the issues of a GitHub repository that have a label to Ducky.
#
#   sh github-issues.sh <owner/repo> <label> list
#   sh github-issues.sh <owner/repo> <label> done <id>
#
# It uses the program `gh`, with the account that is signed in there. Everybody can write in
# the issues of a public repository, so "Other people too" is right for such a list.
# Copy this program out of the repository, read it, then change it as you like.
set -eu

fail() {
  echo "$1" >&2
  exit 1
}

[ $# -ge 3 ] || fail "Use: github-issues.sh <owner/repo> <label> list, or done <id>"
repo=$1
label=$2

case $3 in
list)
  # Ducky takes 1,000 tasks at most. One more makes it refuse the list, and not miss some.
  gh issue list --repo "$repo" --label "$label" --state open --limit 1001 \
    --json number,title,body,url,labels,updatedAt \
    --jq '.[] | {id: (.number | tostring), title: .title[:500], text: .body[:19000], url, labels: [.labels[:20][].name], changedAt: .updatedAt} | tojson'
  ;;
done)
  id=${4:-}
  case $id in
  '' | *[!0-9]*) fail "The ID of an issue has only digits." ;;
  esac
  gh issue close "$id" --repo "$repo"
  ;;
*)
  fail "Use list or done."
  ;;
esac

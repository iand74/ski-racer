#!/bin/sh
# Usage: tools/bump-version.sh 1.2.0  — stamps version.json before a commit so players see "Updated to …"
echo "{ \"version\": \"$1\", \"date\": \"$(date +%F)\" }" > "$(dirname "$0")/../version.json"

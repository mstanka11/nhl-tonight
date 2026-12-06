#!/bin/sh
# Put your GitHub username (and name for the license) into the repository files.
#   scripts/personalize.sh <github-username> ["Your Name"]
set -e
USER_NAME="$1"; FULL_NAME="${2:-$1}"
[ -n "$USER_NAME" ] || { echo "usage: $0 <github-username> [\"Your Name\"]"; exit 1; }
cd "$(dirname "$0")/.."
LOWER=$(echo "$USER_NAME" | tr 'A-Z' 'a-z')
grep -rl --exclude-dir=node_modules --exclude-dir=.git --exclude=publishing.md --exclude=personalize.sh -e 'YOUR_GITHUB_USER' -e 'YOUR NAME' . | while read -r f; do
  case "$f" in
    *docker-compose*|*.env.example|*installation.md|*troubleshooting.md) sed -i "s/YOUR_GITHUB_USER/$LOWER/g" "$f" ;;  # image paths must be lower-case
    *) sed -i "s/YOUR_GITHUB_USER/$USER_NAME/g" "$f" ;;
  esac
  sed -i "s/YOUR NAME/$FULL_NAME/g" "$f"
  echo "updated $f"
done
python3 scripts/build_plugin_manifest.py
echo "Done. Check: grep -r YOUR_GITHUB_USER . --exclude-dir=node_modules"

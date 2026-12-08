#!/bin/sh
# capture-all.sh: run the desktop capture parts and the phone capture in parallel.
#
# Usage (from your working folder, after `render.mjs needr`):
#   sh <skill>/scripts/capture-all.sh [parts] [seconds-per-part]
#     parts             number of parallel desktop parts (default 4)
#     seconds-per-part  capture seconds per part (default 15); the last part takes everything after
# Env: CHROME_PATH (Chrome or chrome-headless-shell; otherwise the harness finds Chrome), CONFIG, URL.
# Logs go to vt1.log … vtN.log and vtp.log. If one part stalls in the intro, re-run that part alone:
#   node <skill>/scripts/capture.mjs desk <part> <from> <to>
set -u
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
case "${1:-}" in -h|--help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;; esac
PARTS=${1:-4}
SPAN=${2:-15}
case "$PARTS$SPAN" in *[!0-9]*) echo "parts and seconds-per-part must be whole numbers" >&2; exit 2 ;; esac
[ "$PARTS" -ge 1 ] && [ "$SPAN" -ge 1 ] || { echo "parts and seconds-per-part must be 1 or more" >&2; exit 2; }
command -v node >/dev/null 2>&1 || { echo "node is not on PATH (Node 18+ is needed)" >&2; exit 2; }
[ -f vt-need.json ] || { echo "vt-need.json is missing: run node $HERE/render.mjs needr first" >&2; exit 2; }
[ -f take/desk.json ] || { echo "take/desk.json is missing: run node $HERE/record.mjs first" >&2; exit 2; }
mkdir -p vt
rm -f vt/full*.json vt/phone.json

i=1
while [ "$i" -le "$PARTS" ]; do
  lo=$(( (i - 1) * SPAN ))
  if [ "$i" -eq "$PARTS" ]; then hi=100000; else hi=$(( i * SPAN )); fi
  node "$HERE/capture.mjs" desk "$i" "$lo" "$hi" > "vt$i.log" 2>&1 &
  i=$(( i + 1 ))
done
node "$HERE/capture.mjs" phone > vtp.log 2>&1 &
wait

echo ALLDONE
bad=0
i=1
while [ "$i" -le "$PARTS" ]; do
  printf 'vt%s.log: ' "$i"; tail -n 1 "vt$i.log"
  grep -q '^done' "vt$i.log" || bad=1
  i=$(( i + 1 ))
done
printf 'vtp.log: '; tail -n 1 vtp.log
grep -q '^done' vtp.log || bad=1
[ "$bad" -eq 0 ] || { echo "Some parts did not finish. Read their logs and re-run those parts on their own." >&2; exit 1; }

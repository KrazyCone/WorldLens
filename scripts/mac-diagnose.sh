#!/bin/bash
# Collect WorldLens launch diagnostics on macOS.
#
# Usage: bash mac-diagnose.sh [path to WorldLens.app]
#
# Writes one report to ~/Desktop/WorldLens-report.txt. The report includes the
# app version, code signature, Gatekeeper result, quarantine flags, startup
# log, crash reports, the macOS log for WorldLens, and 25 seconds of a direct
# launch (WorldLens opens once and is then closed again).

set -u
APP="${1:-/Applications/WorldLens.app}"
OUT="$HOME/Desktop/WorldLens-report.txt"
LAUNCH="$HOME/Desktop/worldlens-launch.txt"
BIN="$APP/Contents/MacOS/WorldLens"

{
  echo "WorldLens launch report"
  echo "Created: $(date)"
  echo
  echo "== macOS =="
  sw_vers
  echo "arch: $(uname -m)"
  sysctl -n machdep.cpu.brand_string 2>/dev/null
  echo
  echo "== app =="
  echo "path: $APP"
  if [ -d "$APP" ]; then
    printf 'version: '
    /usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$APP/Contents/Info.plist" 2>/dev/null || echo "unknown"
    printf 'bundle id: '
    /usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$APP/Contents/Info.plist" 2>/dev/null || echo "unknown"
    file "$BIN" 2>&1
    echo
    echo "-- signature --"
    codesign -dv --verbose=4 "$APP" 2>&1
    codesign --verify --deep --strict --verbose=2 "$APP" 2>&1
    echo
    echo "-- Gatekeeper --"
    spctl -a -vvv -t exec "$APP" 2>&1
    echo
    echo "-- quarantine and other attributes --"
    xattr -l "$APP" 2>&1
  else
    echo "not found at $APP"
  fi
  echo
  echo "== graphics =="
  system_profiler SPDisplaysDataType 2>/dev/null | head -n 40
  echo
  echo "== running processes =="
  pgrep -fl WorldLens 2>/dev/null || echo "none"
  echo
  echo "== startup log =="
  for f in "$HOME/Library/Logs/WorldLens/main.log" "$HOME/Library/Application Support/WorldLens/logs/main.log"; do
    echo "-- $f"
    if [ -f "$f" ]; then
      ls -l "$f"
      tail -n 200 "$f"
    else
      echo "missing"
    fi
  done
  echo
  echo "== crash reports =="
  found=0
  for f in $(ls -t "$HOME/Library/Logs/DiagnosticReports" 2>/dev/null | grep -i worldlens | head -n 5); do
    found=1
    echo "-- $f"
    head -n 40 "$HOME/Library/Logs/DiagnosticReports/$f"
    echo
  done
  if [ "$found" = "0" ]; then echo "none"; fi
  echo
  echo "== system log for WorldLens (last 5 minutes) =="
  log show --last 5m --predicate 'process == "WorldLens"' --style compact 2>/dev/null | head -n 300
  echo
  echo "== direct launch for about 25 seconds =="
  if pgrep -x WorldLens >/dev/null 2>&1; then
    echo "skipped: WorldLens is already running. Quit it, then run this script again."
  elif [ ! -x "$BIN" ]; then
    echo "skipped: $BIN is not executable"
  else
    "$BIN" > "$LAUNCH" 2>&1 &
    pid=$!
    n=0
    while [ "$n" -lt 12 ]; do
      sleep 2
      n=$((n + 1))
      if ! kill -0 "$pid" 2>/dev/null; then break; fi
    done
    if kill -0 "$pid" 2>/dev/null; then
      echo "still running after about 24 seconds; stopping it"
      kill -TERM "$pid" 2>/dev/null
      sleep 2
      kill -9 "$pid" 2>/dev/null
    else
      echo "the process exited by itself"
    fi
    wait "$pid" 2>/dev/null
    echo "-- output --"
    cat "$LAUNCH" 2>/dev/null
    echo "(same output saved to $LAUNCH)"
  fi
} > "$OUT" 2>&1

echo "Report written to $OUT"
open -R "$OUT" 2>/dev/null || true

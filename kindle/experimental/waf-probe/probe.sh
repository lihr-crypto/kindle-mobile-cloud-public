#!/bin/sh
# Standalone, bounded Mesquite test. Never changes the stock browser or services.
set -u
umask 077
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
BASE=$(CDPATH= cd -- "$HERE/../.." && pwd) || exit 1
STATE="$BASE/extensions/papercal-dashboard/state/waf-probe"
RAM_DIR=${PAPERCAL_PROBE_RAM_DIR:-/tmp/papercal-dashboard-probe}
APP='com.papercal.dashboard.fullscreen.probe'
DB='/var/local/appreg.db'
TARGET='/var/local/mesquite/papercal-dashboard-probe'
ENGINE='/usr/bin/mesquite'
SYSLOG='/var/log/messages'
COMMAND="$ENGINE -l $APP -c file://$TARGET/"
mkdir -p "$STATE" || exit 1
log() { printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" >> "$STATE/run.log"; }
check() {
  [ -x "$ENGINE" ] || { log 'Mesquite is not present; no registration changed.'; return 1; }
  [ -f "$DB" ] || { log 'Application registry missing.'; return 1; }
  for tool in sqlite3 lipc-set-prop lipc-get-prop; do
    command -v "$tool" >/dev/null 2>&1 || { log "Required command missing: $tool"; return 1; }
  done
  [ -f "$HERE/web/index.html" ] && [ -f "$HERE/web/config.xml" ] && [ -f "$HERE/web/probe.js" ] && [ -f "$HERE/web/preview.png" ] || { log 'Probe assets incomplete.'; return 1; }
}
install() {
  check || return 1
  [ ! -L "$TARGET" ] || { log 'Refusing target symlink.'; return 1; }
  if [ -e "$TARGET" ] && [ "$(cat "$TARGET/.papercal-probe" 2>/dev/null)" != "$APP" ]; then
    log 'Target belongs to another application; unchanged.'; return 1
  fi
  existing=$(sqlite3 "$DB" "SELECT COUNT(*) FROM handlerIds WHERE handlerId='$APP';") || return 1
  if [ "$existing" != 0 ]; then
    saved=$(sqlite3 "$DB" "SELECT value FROM properties WHERE handlerId='$APP' AND name='command';") || return 1
    [ "$saved" = "$COMMAND" ] || { log 'Registry ID already belongs to another command; unchanged.'; return 1; }
  fi
  mkdir -p "$TARGET" || return 1
  chmod 755 "$TARGET" || return 1
  # Public static test assets only: no dashboard.conf, cookies, or private cache.
  for asset in index.html config.xml probe.js preview.png; do
    [ ! -L "$TARGET/$asset" ] || { log 'Refusing target asset symlink.'; return 1; }
    cp "$HERE/web/$asset" "$TARGET/$asset" || return 1
    chmod 644 "$TARGET/$asset" || return 1
  done
  printf '%s\n' "$APP" > "$TARGET/.papercal-probe"
  chmod 644 "$TARGET/.papercal-probe"
  if [ "$existing" = 0 ]; then
    sqlite3 "$DB" <<SQL
.bail on
.timeout 2000
BEGIN IMMEDIATE;
INSERT INTO handlerIds(handlerId) VALUES('$APP');
INSERT INTO properties(handlerId,name,value) VALUES('$APP','lipcId','$APP');
INSERT INTO properties(handlerId,name,value) VALUES('$APP','command','$COMMAND');
INSERT INTO properties(handlerId,name,value) VALUES('$APP','supportedOrientation','U');
INSERT INTO properties(handlerId,name,value) VALUES('$APP','unloadPolicy','unloadOnPause');
INSERT INTO properties(handlerId,name,value) VALUES('$APP','searchbar-mode','transient');
COMMIT;
SQL
    [ "$?" -eq 0 ] || { log 'Probe registration failed.'; return 1; }
  fi
  log 'Own probe app prepared; stock browser and system services unchanged.'
}
unregister() {
  [ -f "$DB" ] || return 0
  saved=$(sqlite3 "$DB" "SELECT value FROM properties WHERE handlerId='$APP' AND name='command';") || return 1
  [ "$saved" = "$COMMAND" ] || return 0
  sqlite3 "$DB" <<SQL
.bail on
.timeout 2000
BEGIN IMMEDIATE;
DELETE FROM properties WHERE handlerId='$APP';
DELETE FROM handlerIds WHERE handlerId='$APP';
COMMIT;
SQL
}
active_app() { lipc-get-prop -s com.lab126.appmgrd activeApp 2>/dev/null || :; }
capture_log() {
  if [ -r "$SYSLOG" ]; then
    tail -n 1200 "$SYSLOG" | grep -Ei 'mesquite|papercal|appmgrd' |
      sed 's/https[^ ]*/<url>/g; s/[a-f0-9]\{64\}/<redacted>/g' |
      tail -n 160 > "$STATE/system.log"
  fi
}
native_preflight() {
  "$HERE/window-tool" > "$STATE/native-preflight.log" 2>&1
  code=$?; printf 'startup=%s expected=64\n' "$code" >> "$STATE/native-preflight.log"
  [ "$code" -eq 64 ] || return 1
  "$HERE/window-tool" identify 0x1 1 >> "$STATE/native-preflight.log" 2>&1
  code=$?; printf 'ownership-rejection=%s expected=68\n' "$code" >> "$STATE/native-preflight.log"
  [ "$code" -eq 68 ]
}
watchdog() {
  watched_session=${1:-}
  [ -n "$watched_session" ] || return 1
  sleep 45
  [ "$(cat "$RAM_DIR/session.id" 2>/dev/null)" = "$watched_session" ] || return 0
  active=$(lipc-get-prop -s com.lab126.appmgrd activeApp 2>/dev/null || :)
  if [ "$active" = 'com.papercal.dashboard.fullscreen.probe' ]; then
    # The watchdog script, session and log all live in RAM. Request Home before
    # touching /mnt/us, which is unavailable when USB storage is connected.
    lipc-set-prop com.lab126.appmgrd start app://com.lab126.booklet.home >> "$RAM_DIR/watchdog.log" 2>&1 || :
  fi
}
arm_watchdog() {
  mkdir -p "$RAM_DIR" || return 1
  printf '%s\n' "$1" > "$RAM_DIR/session.id" || return 1
  {
    printf '#!/bin/sh\nRAM_DIR=$2\n'
    sed -n '/^watchdog() {/,/^}/p' "$HERE/probe.sh"
    printf 'watchdog "$1"\n'
  } > "$RAM_DIR/watchdog.sh" || return 1
  nohup sh "$RAM_DIR/watchdog.sh" "$1" "$RAM_DIR" < /dev/null >> "$RAM_DIR/watchdog.log" 2>&1 &
}

capture_phase() {
  phase=$1
  [ "$(active_app)" = "$APP" ] || { log "Skipping $phase capture outside own app."; return 0; }
  if command -v xwininfo >/dev/null 2>&1; then
    xwininfo -display :0.0 -root -tree > "$STATE/windows-$phase.txt" 2>&1 || :
    window_id=
    window_pid=$(lipc-get-prop -i com.lab126.appmgrd activeAppPid 2>/dev/null || :)
    case "$window_pid" in ''|*[!0-9]*) log 'No active app PID; window changes refused.'; return 0 ;; esac
    candidates=$(awk '$1 ~ /^0x/ && index($0,"L:A") && index($0,"N:application") && index($0,"MapState=IsViewable") {print $1}' "$STATE/windows-$phase.txt")
    for candidate in $candidates; do
      if "$HERE/window-tool" identify "$candidate" "$window_pid" >> "$STATE/ownership-$phase.txt" 2>&1; then window_id=$candidate; break; fi
    done
    if [ -n "$window_id" ] && [ -x "$HERE/window-tool" ]; then
      "$HERE/window-tool" "$phase" "$window_id" "$window_pid" > "$STATE/snapshot-$phase.txt" 2>&1 || :
    fi
  fi
  if [ -r "$SYSLOG" ]; then tail -n 1500 "$SYSLOG" | grep 'papercal_probe' | tail -n 30 > "$STATE/js-$phase.txt"; fi
}
run() {
  [ ! -f "$HERE/DISABLED" ] || { log 'Probe disabled; use Papercal-Recover.'; return 1; }
  caller=${1:-}
  case "$caller" in ''|*[!0-9]*) return 1 ;; esac
  [ "${#caller}" -le 10 ] && [ "$caller" -gt 1 ] || return 1
  # Every device run is one-shot. The repaired native tool must pass without
  # opening X11 or registering an app before this diagnostic can show a window.
  printf 'One-shot V5 inspection consumed.\n' > "$HERE/DISABLED" || return 1
  if ! native_preflight; then
    log 'Native preflight failed; restoring established browser without a test window.'
    exec "$HERE/recover.sh" repair
  fi
  for phase in before after; do
    : > "$STATE/ownership-$phase.txt"
    rm -f "$STATE/$phase.pgm" "$STATE/snapshot-$phase.txt"
  done
  rm -f "$STATE/window-title.txt"
  i=0
  while kill -0 "$caller" 2>/dev/null; do
    i=$((i+1)); [ "$i" -le 10 ] || { log 'Scriptlet did not release; aborted.'; return 1; }
    sleep 1
  done
  sleep 3
  {
    printf 'Probe version: 2026-10-15-waf-5\n'; uname -sr
    printf 'Before launch: '; active_app
    ls -l "$ENGINE"
  } > "$STATE/device-report.txt" 2>&1
  install || return 1
  session="$(date -u '+%s')-$$"
  printf '%s\n' "$session" > "$STATE/session.id"
  arm_watchdog "$session" || { unregister; return 1; }
  log 'Requesting managed native Web app after native preflight.'
  if ! lipc-set-prop com.lab126.appmgrd start "app://$APP" >> "$STATE/run.log" 2>&1; then
    log 'App manager rejected launch.'; exec "$HERE/recover.sh" repair
  fi
  # Collect only local capability metadata, never app data or credentials.
  sqlite3 "$DB" "SELECT handlerId,name,value FROM properties WHERE handlerId IN ('$APP','com.lab126.browser','com.lab126.mfa','com.lab126.store') AND (name IN ('command','lipcId','unloadPolicy') OR name LIKE '%view%' OR name LIKE '%search%' OR name LIKE '%chrome%');" > "$STATE/app-properties.txt" 2>&1 || :
  cp "$ENGINE" "$STATE/mesquite.bin" 2>/dev/null || :
  for tool in xprop xwininfo wmctrl lipc-probe; do command -v "$tool"; done > "$STATE/native-tools.txt" 2>&1
  if command -v ldd >/dev/null 2>&1; then ldd "$ENGINE" > "$STATE/engine-libraries.txt" 2>&1 || :; fi
  # Ask only our own registered engine to use its native fullscreen mode, and
  # only when it actually publishes the documented switchViewMode property.
  sleep 2
  if command -v lipc-probe >/dev/null 2>&1; then
    # Default probe lists property metadata; do not invoke verbose value getters.
    lipc-probe "$APP" > "$STATE/engine-properties.txt" 2>&1 || :
    if grep -q 'switchViewMode' "$STATE/engine-properties.txt"; then
      if lipc-set-prop "$APP" switchViewMode fullscreen >> "$STATE/run.log" 2>&1; then log 'Own engine accepted fullscreen mode request.';
      else log 'Own engine rejected fullscreen mode request.'; fi
    else log 'Own engine does not publish switchViewMode; no mode command sent.'; fi
  fi
  # Inspect the actual window title before and after one owned-window change.
  # The helper rejects foreign IDs, non-application layers and ambiguous tags.
  sleep 5
  capture_phase before
  if [ "$(active_app)" = "$APP" ] && [ -n "${window_id:-}" ] && [ -x "$HERE/window-tool" ]; then
    "$HERE/window-tool" title "$window_id" "$window_pid" > "$STATE/window-title.txt" 2>&1 || :
  fi
  sleep 5
  capture_phase after
  capture_log
  log 'Inspection captured; restoring the established browser.'
  exec "$HERE/recover.sh" repair
}
case "${1:-start}" in
  start)
    [ ! -f "$HERE/DISABLED" ] || { log 'Probe disabled; use Papercal-Recover.'; exit 1; }
    check || exit 1
    command -v nohup >/dev/null 2>&1 || exit 1
    log 'Queueing standalone native probe; no changes to Papercal-Start.'
    nohup "$HERE/probe.sh" run "$$" < /dev/null > "$STATE/helper.log" 2>&1 & ;;
  run) run "${2:-}" ;;
  watchdog) watchdog "${2:-}" ;;
  native-check) native_preflight ;;
  arm-watchdog) arm_watchdog "${2:-}" ;;
  install) install ;;
  unregister) unregister ;;
  *) exit 2 ;;
esac

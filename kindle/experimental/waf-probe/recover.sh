#!/bin/sh
# Restore the already-working browser; gather local-only native diagnostics.
set -u
umask 077
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
BASE=$(CDPATH= cd -- "$HERE/../.." && pwd) || exit 1
STATE="$BASE/extensions/papercal-dashboard/state/recovery"
APP='com.papercal.dashboard.fullscreen.probe'
DB='/var/local/appreg.db'
COMMAND="/usr/bin/mesquite -l $APP -c file:///var/local/mesquite/papercal-dashboard-probe/"
BROWSER="$BASE/extensions/papercal-dashboard/bin/dashboard.sh"
mkdir -p "$STATE" || exit 1
collect() {
  {
    date -u '+%Y-%m-%dT%H:%M:%SZ'
    printf 'DISPLAY=%s\nLD_PRELOAD=%s\nLD_LIBRARY_PATH=%s\n' "${DISPLAY:-}" "${LD_PRELOAD:-}" "${LD_LIBRARY_PATH:-}"
  } > "$STATE/environment.txt"
  if [ -r /var/log/messages ]; then
    tail -n 6000 /var/log/messages | grep -Ei 'window-tool|stackdumpd|signal_number.*11|segfault' | tail -n 180 > "$STATE/native-crash.log"
  fi
  if command -v dmesg >/dev/null 2>&1; then
    dmesg | grep -Ei 'window-tool|segfault|unhandled|pc is at|lr is at' | tail -n 80 > "$STATE/kernel-crash.log"
  fi
  # ldd reads dependency metadata; never re-run the crashing helper main.
  if command -v ldd >/dev/null 2>&1; then
    ldd "$HERE/window-tool" > "$STATE/dependencies.txt" 2>&1 || :
    awk '$2=="=>" && $3 ~ /^\// {print $3} $1 ~ /^\// {print $1}' "$STATE/dependencies.txt" > "$STATE/library-paths.txt"
    while IFS= read -r library; do
      case "$library" in /lib/*|/usr/lib/*) ;; *) continue ;; esac
      case "$library" in *'..'*) continue ;; esac
      name=${library##*/}; case "$name" in ''|*[!A-Za-z0-9._+-]*) continue ;; esac
      [ -f "$library" ] || continue
      bytes=$(wc -c < "$library" | tr -d ' \n')
      [ "$bytes" -le 8388608 ] || continue
      destination="$STATE/rootfs$library"
      mkdir -p "${destination%/*}" || continue
      cp -L "$library" "$destination" 2>/dev/null || :
    done < "$STATE/library-paths.txt"
  fi
  mkdir -p "$STATE/rootfs/usr/bin"
  cp /usr/bin/mesquite "$STATE/rootfs/usr/bin/mesquite" 2>/dev/null || :
}
repair() {
  # Invalidate only our old test watchdogs. Keep personal dashboard.conf intact.
  if [ -d /tmp/papercal-dashboard-probe ]; then printf 'recovered\n' > /tmp/papercal-dashboard-probe/session.id; fi
  printf 'recovered\n' > "$BASE/extensions/papercal-dashboard/state/waf-probe/session.id"
  lipc-set-prop com.lab126.appmgrd stop "$APP" > "$STATE/stop-probe.log" 2>&1 || :
  if [ -r "$DB" ]; then
    saved=$(sqlite3 "$DB" "SELECT value FROM properties WHERE handlerId='$APP' AND name='command';") || saved=
    if [ "$saved" = "$COMMAND" ]; then
      sqlite3 "$DB" <<SQL
.bail on
.timeout 2000
BEGIN IMMEDIATE;
DELETE FROM properties WHERE handlerId='$APP';
DELETE FROM handlerIds WHERE handlerId='$APP';
COMMIT;
SQL
    fi
  fi
  # This entry has already displayed real frames on the device. Its existing
  # delayed handoff handles Scriptlet cleanup and retains the browser Home menu.
  exec "$BROWSER" browser current
}
case "${1:-run}" in
  collect) collect ;;
  repair) repair ;;
  run) collect; repair ;;
  *) exit 2 ;;
esac

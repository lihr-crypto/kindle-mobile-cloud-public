#!/bin/sh
# Foreground X11 viewer with private cache refresh and owned-process cleanup.
set -u
umask 077
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
SELF="$HERE/native.sh"
APP=$(CDPATH= cd -- "$HERE/.." && pwd) || exit 1
DASHBOARD="$APP/bin/dashboard.sh"
STATE="$APP/state/native-viewer"
RAM=${PAPERCAL_VIEWER_RAM:-/tmp/papercal-dashboard-viewer}
mkdir -p "$STATE" || exit 1

check_frame() {
  "$VIEWER" --check "$1" >> "$STATE/preflight.log" 2>&1; checked=$?
  if [ "$checked" -eq 126 ]; then
    VIEWER="$HERE/native-viewer"
    printf 'RAM execution unavailable; using owned installed binary.\n' >> "$STATE/preflight.log"
    "$VIEWER" --check "$1" >> "$STATE/preflight.log" 2>&1; checked=$?
  fi
  return "$checked"
}
owned_owner() {
  owner=${1:-}; case "$owner" in ''|*[!0-9]*) return 1 ;; esac
  [ "$owner" -gt 1 ] && kill -0 "$owner" 2>/dev/null || return 1
  if [ -r "/proc/$owner/cmdline" ]; then
    tr '\000' '\n' < "/proc/$owner/cmdline" | awk -v script="$SELF" '
      $0==script {if ((getline)>0 && ($0=="run" || $0=="trial")) found=1}
      END {exit !found}'
  else
    command_line=$(ps -p "$owner" -o command= 2>/dev/null || :)
    case "$command_line" in *"$SELF run"*|*"$SELF trial"*) return 0 ;; *) return 1 ;; esac
  fi
}
stop_viewer() {
  [ -r "$RAM/lock/pid" ] || return 0
  owner=$(cat "$RAM/lock/pid" 2>/dev/null || :)
  owned_owner "$owner" || return 0
  kill -TERM "$owner" 2>/dev/null || return 0
  for attempt in 1 2 3 4 5; do
    [ -f "$RAM/lock/pid" ] && owned_owner "$owner" || return 0
    sleep 1
  done
  printf 'Native viewer did not finish stopping.\n' >&2; return 1
}
worker_cleanup() {
  for child in "${worker_fetch:-}" "${worker_sleep:-}"; do
    [ -z "$child" ] || { kill "$child" 2>/dev/null || :; wait "$child" 2>/dev/null || :; }
  done
}
fetch_cache() {
  trap - EXIT
  inner=
  trap '[ -z "$inner" ] || { kill "$inner" 2>/dev/null || :; wait "$inner" 2>/dev/null || :; }; exit 0' HUP INT TERM
  "$DASHBOARD" cache "$1" >> "$STATE/sync.log" 2>&1 & inner=$!
  wait "$inner"; result=$?; inner=
  printf '%s\n' "$result" > "$RAM/fetch.next"
  mv -f "$RAM/fetch.next" "$RAM/fetch.result"
}
stage_frame() {
  [ -f "$APP/cache/$1.png" ] || return 0
  if cp "$APP/cache/$1.png" "$RAM/frame.next"; then mv -f "$RAM/frame.next" "$RAM/frame.png"; fi
}
refresh_worker() {
  trap - EXIT
  worker_fetch= worker_sleep=; interval=60; page=$2; deadline=0
  configured=$(sed -n 's/^POLL_SECONDS=\([0-9]*\)$/\1/p' "$APP/dashboard.conf" 2>/dev/null || :)
  case "$configured" in ''|*[!0-9]*) ;; *)
    if [ "${#configured}" -le 4 ] && [ "$configured" -ge 60 ] && [ "$configured" -le 3600 ]; then interval=$configured; fi ;;
  esac
  trap 'worker_cleanup; exit 0' HUP INT TERM
  while kill -0 "$1" 2>/dev/null; do
    if mv -f "$RAM/command" "$RAM/command.read" 2>/dev/null; then
      action=$(cat "$RAM/command.read"); rm -f "$RAM/command.read"
      case "$action" in weather|work|current|refresh)
        if [ -n "$worker_fetch" ]; then kill "$worker_fetch" 2>/dev/null || :; wait "$worker_fetch" 2>/dev/null || :; worker_fetch=; fi
        rm -f "$RAM/fetch.result" "$RAM/fetch.next"
        if [ "$action" != refresh ]; then page=$action; stage_frame "$page"; fi
        printf '%s\n' "$page" > "$STATE/page"
        printf '%s menu=%s page=%s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$action" "$page" >> "$STATE/runtime.txt"
        deadline=0 ;;
      esac
    fi
    if [ -n "$worker_fetch" ] && [ -f "$RAM/fetch.result" ]; then
      wait "$worker_fetch" || :; worker_fetch=
      result=$(cat "$RAM/fetch.result"); rm -f "$RAM/fetch.result"
      if [ "$result" = 0 ]; then stage_frame "$page"; fi
      deadline=$(($(date '+%s')+interval))
    fi
    if [ -z "$worker_fetch" ] && [ "$(date '+%s')" -ge "$deadline" ]; then fetch_cache "$page" & worker_fetch=$!; fi
    sleep 1 & worker_sleep=$!; wait "$worker_sleep" || :; worker_sleep=
  done
  worker_cleanup
}
# Reset only the idle timer while our actual X11 window is visible.
# This property does not wake a sleeping device or change its configured timeout.
power_stop_child() {
  [ -n "${power_child:-}" ] || return 0
  if ! kill -TERM "$power_child" 2>/dev/null; then wait "$power_child" 2>/dev/null || :; power_child=; return 0; fi
  if kill -0 "$power_child" 2>/dev/null; then sleep 1; fi
  if kill -0 "$power_child" 2>/dev/null; then kill -KILL "$power_child" 2>/dev/null || :; fi
  wait "$power_child" 2>/dev/null || :; power_child=
}
power_cleanup() {
  trap '' HUP INT TERM
  if [ -n "${power_sleeper:-}" ]; then kill "$power_sleeper" 2>/dev/null || :; wait "$power_sleeper" 2>/dev/null || :; power_sleeper=; fi
  power_stop_child
  printf '%s keep-awake=stopped pulses=%s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "${power_pulses:-0}" >> "$STATE/awake.log"
}
power_command() {
  "$@" > "$RAM/power-value" 2>/dev/null & power_child=$!
  for power_tick in 1 2 3; do
    kill -0 "$power_child" 2>/dev/null || break
    sleep 1 & power_sleeper=$!; wait "$power_sleeper" || :; power_sleeper=
  done
  if kill -0 "$power_child" 2>/dev/null; then power_stop_child; power_value=; return 124; fi
  wait "$power_child"; power_result=$?; power_child=
  power_value=$(cat "$RAM/power-value" 2>/dev/null || :)
  return "$power_result"
}
power_status() {
  [ "${power_mode:-}" != "$1" ] || return 0
  power_mode=$1
  printf '%s keep-awake=%s pulses=%s state=%s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$power_mode" "$power_pulses" "${power_state:-unknown}" >> "$STATE/awake.log"
}
awake_loop() {
  trap - EXIT
  power_child= power_sleeper= power_mode=; power_pulses=0; power_ticks=30; power_interval=30
  case "${PAPERCAL_AWAKE_SECONDS:-}" in ''|*[!0-9]*) ;; *)
    if [ "${#PAPERCAL_AWAKE_SECONDS}" -le 2 ] && [ "$PAPERCAL_AWAKE_SECONDS" -ge 1 ] && [ "$PAPERCAL_AWAKE_SECONDS" -le 30 ]; then power_interval=$PAPERCAL_AWAKE_SECONDS; fi ;;
  esac
  trap 'power_cleanup; exit 0' HUP INT TERM
  if ! command -v lipc-get-prop >/dev/null 2>&1 || ! command -v lipc-set-prop >/dev/null 2>&1; then power_status unavailable; return 0; fi
  while kill -0 "$1" 2>/dev/null && kill -0 "$2" 2>/dev/null; do
    power_visible=$(cat "$RAM/visibility" 2>/dev/null || :)
    if [ "$power_visible" != visible ]; then
      power_status covered
    elif [ "$power_ticks" -ge "$power_interval" ]; then
      owned_owner "$1" || break
      power_ticks=0
      if power_command lipc-get-prop -s com.lab126.powerd state; then
        power_state=$power_value
        if [ "$power_state" = active ] && [ "$(cat "$RAM/visibility" 2>/dev/null || :)" = visible ]; then
          if power_command lipc-set-prop -i com.lab126.powerd touchScreenSaverTimeout 1; then
            power_pulses=$((power_pulses+1)); power_status active
          else power_status unsupported; fi
        else power_status sleeping; fi
      else power_status unavailable; fi
    fi
    power_ticks=$((power_ticks+1))
    sleep 1 & power_sleeper=$!; wait "$power_sleeper" || :; power_sleeper=
  done
  power_cleanup
}

cleanup() {
  for child in "${awake_pid:-}" "${worker_pid:-}" "${viewer_pid:-}" "${watchdog_pid:-}" "${bootstrap_pid:-}"; do
    [ -z "$child" ] || { kill "$child" 2>/dev/null || :; wait "$child" 2>/dev/null || :; }
  done
  awake_pid= worker_pid= viewer_pid= watchdog_pid= bootstrap_pid=
  if [ "$(cat "$RAM/lock/pid" 2>/dev/null)" = "$$" ]; then rm -f "$RAM/lock/pid"; rmdir "$RAM/lock" 2>/dev/null || :; fi
}
home_handoff() {
  caller=${1:-}; case "$caller" in ''|*[!0-9]*) return 1 ;; esac
  count=0
  while kill -0 "$caller" 2>/dev/null; do
    count=$((count+1)); [ "$count" -lt 10 ] || return 1; sleep 1
  done
  sleep 3
  active=$(lipc-get-prop -s com.lab126.appmgrd activeApp 2>/dev/null || :)
  case "$active" in
    tech.hackerdude.shell_integration.launcher|com.papercal.dashboard.viewer)
      lipc-set-prop com.lab126.appmgrd start app://com.lab126.booklet.home >> "$STATE/home.log" 2>&1 ;;
  esac
}
run_viewer() {
  duration=$1; page=${2:-current}
  case "$page" in current|weather|work) ;; *) return 64 ;; esac
  [ ! -L "$RAM" ] || return 1
  mkdir -p "$RAM" || return 1
  chmod 700 "$RAM" || return 1
  if ! mkdir "$RAM/lock" 2>/dev/null; then
    previous=$(cat "$RAM/lock/pid" 2>/dev/null || :)
    case "$previous" in ''|*[!0-9]*) previous= ;; esac
    if owned_owner "$previous"; then
      printf 'Viewer is already active; leaving it unchanged.\n'; return 0
    fi
    rm -f "$RAM/lock/pid"; rmdir "$RAM/lock" 2>/dev/null || return 1
    mkdir "$RAM/lock" || return 1
  fi
  printf '%s\n' "$$" > "$RAM/lock/pid"
  awake_pid= viewer_pid= worker_pid= watchdog_pid= bootstrap_pid=
  trap cleanup EXIT
  trap 'exit 143' HUP INT TERM
  cp "$HERE/native-viewer" "$RAM/viewer" || return 1
  chmod 700 "$RAM/viewer" || return 1
  seed=; VIEWER="$RAM/viewer"
  for candidate in "$APP/cache/$page.png" "$APP/preview/$page.png" "$APP/cache/weather.png" "$APP/preview/weather.png"; do
    [ -f "$candidate" ] || continue
    if check_frame "$candidate"; then seed=$candidate; break; fi
  done
  if [ -z "$seed" ]; then
    "$DASHBOARD" cache "$page" >> "$STATE/sync.log" 2>&1 & bootstrap_pid=$!
    wait "$bootstrap_pid"; fetched=$?; bootstrap_pid=
    if [ "$fetched" -eq 0 ] && check_frame "$APP/cache/$page.png"; then seed="$APP/cache/$page.png"; fi
  fi
  [ -n "$seed" ] || { printf 'No valid cached PNG; opening browser backup.\n'; return 1; }
  cp "$seed" "$RAM/frame.png" || return 1
  rm -f "$RAM/command" "$RAM/command.next" "$RAM/command.read" "$RAM/fetch.result" "$RAM/fetch.next"
  printf '%s\n' "$page" > "$STATE/page"
  rm -f "$RAM/visibility" "$RAM/visibility.next"
  export PAPERDESK_COMMAND_FILE="$RAM/command" PAPERDESK_MENU_IMAGE="$HERE/toolbar.png" PAPERDESK_VISIBILITY_FILE="$RAM/visibility"
  "$DASHBOARD" stop-fbink > /dev/null 2>&1 || return 1
  printf '%s native-viewer-v3 duration=%s page=%s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$duration" "$page" > "$STATE/runtime.txt"
  printf '2026-10-16-native-3 mode=native page=%s\n' "$page" > "$APP/state/runtime-version.txt"
  "$VIEWER" "$RAM/frame.png" "$duration" >> "$STATE/viewer.log" 2>&1 & viewer_pid=$!
  refresh_worker "$viewer_pid" "$page" & worker_pid=$!
  awake_loop "$$" "$viewer_pid" & awake_pid=$!
  if [ "$duration" -gt 0 ]; then
    cat > "$RAM/guard.sh" <<'GUARD'
#!/bin/sh
pid=$1; binary=$2; limit=$3
sleep "$limit" & sleeper=$!
trap 'kill "$sleeper" 2>/dev/null || :; wait "$sleeper" 2>/dev/null || :; exit 0' HUP INT TERM
wait "$sleeper" || exit 0
# The executable is unique to this viewer (RAM or installed); never signal another app.
[ "$(readlink "/proc/$pid/exe" 2>/dev/null)" = "$binary" ] || exit 0
kill -TERM "$pid" 2>/dev/null || :
GUARD
    sh "$RAM/guard.sh" "$viewer_pid" "$VIEWER" "$((duration+20))" >> "$STATE/guard.log" 2>&1 & watchdog_pid=$!
  fi
  wait "$viewer_pid"; result=$?; viewer_pid=
  cleanup
  trap - EXIT HUP INT TERM
  printf 'viewer-result=%s\n' "$result" >> "$STATE/viewer.log"
  if [ "$result" -eq 0 ]; then nohup "$SELF" home-handoff "$$" < /dev/null >> "$STATE/home.log" 2>&1 & fi
  return "$result"
}
case "${1:-run}" in
  trial) run_viewer 90 "${2:-current}" ;;
  run) run_viewer 0 "${2:-current}" ;;
  stop) stop_viewer ;;
  status) if owned_owner "$(cat "$RAM/lock/pid" 2>/dev/null || :)"; then printf 'Native viewer: running\n'; else printf 'Native viewer: stopped\n'; fi ;;
  home-handoff) home_handoff "${2:-}" ;;
  *) exit 2 ;;
esac

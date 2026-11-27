#!/bin/sh
# KUAL / Scriptlet companion. No GUI, power, network or firmware settings are changed.
set -u
umask 077

SELF_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
BASE=$(CDPATH= cd -- "$SELF_DIR/.." && pwd) || exit 1
SELF="$SELF_DIR/dashboard.sh"
RUNTIME_VERSION='2026-10-16-native-3'
CONFIG="$BASE/dashboard.conf"
STATE="$BASE/state"
CACHE="$BASE/cache"
mkdir -p "$STATE" "$CACHE" || exit 1
chmod 700 "$STATE" "$CACHE" 2>/dev/null || :

say() { printf '%s\n' "$*"; }
note() {
  printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" > "$STATE/last-status.txt"
  say "$(date -u '+%Y-%m-%dT%H:%M:%SZ') $*"
}
fail() { note "$*" >&2; return 1; }

load_config() {
  [ -f "$CONFIG" ] || { fail 'Missing dashboard.conf; download it from phone settings.'; return 1; }
  [ ! -L "$CONFIG" ] || { fail 'Config symlinks are not supported.'; return 1; }
  chmod 600 "$CONFIG" 2>/dev/null || { fail 'Cannot restrict dashboard.conf permissions.'; return 1; }
  DASHBOARD_URL= DEVICE_TOKEN= FBINK_PATH=auto POLL_SECONDS=60
  seen_url= seen_token= seen_fbink= seen_poll=
  while IFS= read -r config_line || [ -n "$config_line" ]; do
    # The file is data, never shell code. Strip a Windows text-file CR only.
    config_line=$(printf '%s' "$config_line" | tr -d '\r')
    case "$config_line" in ''|'#'*) continue ;; esac
    case "$config_line" in *=*) ;; *) fail 'Invalid config line.'; return 1 ;; esac
    config_key=${config_line%%=*}; config_value=${config_line#*=}
    case "$config_key" in
      DASHBOARD_URL) [ -z "$seen_url" ] || { fail 'Duplicate config key.'; return 1; }; DASHBOARD_URL=$config_value; seen_url=1 ;;
      DEVICE_TOKEN) [ -z "$seen_token" ] || { fail 'Duplicate config key.'; return 1; }; DEVICE_TOKEN=$config_value; seen_token=1 ;;
      FBINK_PATH) [ -z "$seen_fbink" ] || { fail 'Duplicate config key.'; return 1; }; FBINK_PATH=$config_value; seen_fbink=1 ;;
      POLL_SECONDS) [ -z "$seen_poll" ] || { fail 'Duplicate config key.'; return 1; }; POLL_SECONDS=$config_value; seen_poll=1 ;;
      *) fail 'Unknown config key.'; return 1 ;;
    esac
  done < "$CONFIG"
  # A device token may only be sent to the known dashboard deployment.
  [ "$DASHBOARD_URL" = 'https://dashboard.example.com' ] || {
    fail 'Dashboard origin does not match the trusted site.'; return 1;
  }
  case "$DEVICE_TOKEN" in ''|*[!0-9a-f]*) fail 'Invalid device token.'; return 1 ;; esac
  [ "${#DEVICE_TOKEN}" -eq 64 ] || { fail 'Invalid device token.'; return 1; }
  case "$POLL_SECONDS" in ''|*[!0-9]*) fail 'Invalid refresh interval.'; return 1 ;; esac
  [ "${#POLL_SECONDS}" -le 4 ] && [ "$POLL_SECONDS" -ge 60 ] && [ "$POLL_SECONDS" -le 3600 ] || {
    fail 'Refresh interval must be 60 to 3600 seconds.'; return 1;
  }
  command -v curl >/dev/null 2>&1 || { fail 'curl is required; no insecure download fallback is enabled.'; return 1; }
  [ "${1:-frame}" != browser ] || return 0
  if [ "$FBINK_PATH" = auto ]; then
    FBINK_PATH=
    for candidate in "$BASE/bin/fbink" /mnt/us/libkh/bin/fbink /mnt/us/bin/fbink /mnt/us/extensions/FBInk/bin/fbink /mnt/us/koreader/fbink; do
      if [ -x "$candidate" ]; then FBINK_PATH=$candidate; break; fi
    done
    if [ -z "$FBINK_PATH" ]; then FBINK_PATH=$(command -v fbink 2>/dev/null || :); fi
  fi
  case "$FBINK_PATH" in /*) ;; *) fail 'FBInk not found; set an absolute FBINK_PATH in dashboard.conf.'; return 1 ;; esac
  [ -x "$FBINK_PATH" ] || { fail 'Configured FBInk is not executable.'; return 1; }
}

valid_png() {
  [ -f "$1" ] || return 1
  png_size=$(wc -c < "$1" | tr -d ' \n')
  [ "$png_size" -ge 57 ] && [ "$png_size" -le 5242880 ] || return 1
  [ "$(od -An -tx1 -N8 "$1" | tr -d ' \n')" = 89504e470d0a1a0a ] || return 1
  [ "$(od -An -tx1 -j8 -N8 "$1" | tr -d ' \n')" = 0000000d49484452 ] || return 1
  [ "$(tail -c 12 "$1" | od -An -tx1 | tr -d ' \n')" = 0000000049454e44ae426082 ] || return 1
  # Reject unreasonable dimensions before handing the image to FBInk.
  od -An -tu1 -j16 -N8 "$1" | awk '{
    w=$1*16777216+$2*65536+$3*256+$4;
    h=$5*16777216+$6*65536+$7*256+$8;
    exit !(w>0 && h>0 && w<=4096 && h<=4096);
  }'
}

paint() {
  [ "$2" != cache ] || return 0
  if [ "$2" = flash ]; then
    "$FBINK_PATH" --quiet --flash --img "$1" --image 'w=-2,h=-2,halign=CENTER,valign=CENTER' --wait > "$STATE/paint-last.txt" 2>&1
  else
    "$FBINK_PATH" --quiet --img "$1" --image 'w=-2,h=-2,halign=CENTER,valign=CENTER' --wait > "$STATE/paint-last.txt" 2>&1
  fi
  paint_result=$?
  printf '%s mode=%s exit=%s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$2" "$paint_result" >> "$STATE/paint-results.log"
  return "$paint_result"
}

report_diag() {
  [ -r "$STATE/diagnostic-session" ] || return 0
  # Diagnostics must never hold up a wake repaint while Wi-Fi is unavailable.
  (trap - EXIT HUP INT TERM USR1; send_diag "$@") >/dev/null 2>&1 &
}

send_diag() {
  # Temporary, content-free diagnostics; the marker grants no API access.
  [ -r "$STATE/diagnostic-session" ] || return 0
  IFS=' ' read -r diag_id diag_until < "$STATE/diagnostic-session" || return 0
  case "$diag_id" in ''|*[!0-9a-f]*) return 0 ;; esac
  [ "${#diag_id}" -eq 16 ] || return 0
  case "$diag_until" in ''|*[!0-9]*) return 0 ;; esac
  diag_now=$(date -u '+%s')
  [ "$diag_until" -gt "$diag_now" ] && [ "$diag_until" -le $((diag_now + 7200)) ] || return 0
  curl --silent --connect-timeout 2 --max-time 3 --output /dev/null --get \
    --data-urlencode "diag=$diag_id" --data-urlencode "event=$1" \
    --data-urlencode "code=${2:-0}" --data-urlencode "time=$diag_now" \
    'https://dashboard.example.com/api/health' >/dev/null 2>&1 || :
}

show_page() {
  page=$1; flash_mode=$2
  case "$page" in current|weather|work) ;; *) fail 'Unknown page.'; return 1 ;; esac
  if [ "$flash_mode" = cache ]; then load_config browser || return 1
  else load_config || return 1; fi
  download=$(mktemp "$CACHE/.download-$page.XXXXXX") || { fail 'Cannot create image temp file.'; return 1; }
  # Tokens are supplied on stdin, never in URLs, curl argv, or diagnostic logs.
  # Do not follow redirects: an unexpected redirect must not receive our token.
  http_output=$(mktemp "$CACHE/.http-$page.XXXXXX") || { rm -f "$download"; return 1; }
  printf 'url = "%s/api/device/frame/%s.png"\nheader = "Authorization: Bearer %s"\n' "$DASHBOARD_URL" "$page" "$DEVICE_TOKEN" |
    curl --config - --fail --silent --connect-timeout 10 --max-time 30 --write-out '%{http_code}' --output "$download" > "$http_output" 2>/dev/null &
  network_pid=$!
  wait "$network_pid"
  network_result=$?
  if [ "${wake_requested:-0}" -eq 1 ]; then
    kill "$network_pid" 2>/dev/null || :
    wait "$network_pid" 2>/dev/null || :
    network_pid=
    rm -f "$download" "$http_output"
    http_output=
    note 'Wake: canceled pending request before repaint.'
    return 0
  fi
  network_pid=
  http_code=$(cat "$http_output" | tr -cd '0-9' | tail -c 3)
  rm -f "$http_output"
  http_output=
  if [ "$network_result" -eq 0 ]; then
    if valid_png "$download"; then
      if paint "$download" "$flash_mode"; then
        if mv -f "$download" "$CACHE/$page.png"; then
          chmod 600 "$CACHE/$page.png" 2>/dev/null || :
          date -u '+%Y-%m-%dT%H:%M:%SZ' > "$CACHE/$page.updated-at.txt"
          printf '%s\n' "$page" > "$STATE/last-page.txt"
          note "Updated $page page."
          report_diag frame 0
          return 0
        fi
        rm -f "$download"
        fail 'Image displayed, but its cache could not be saved.'; return 1
      fi
      failure='FBInk could not display the downloaded PNG.'
    else
      failure='Server response is not a supported PNG.'
    fi
  else
    failure="Image request failed (curl=$network_result HTTP=${http_code:-000}); check Wi-Fi, TLS certificates and device token."
    report_diag network "$network_result"
  fi
  rm -f "$download"
  if [ -f "$CACHE/$page.png" ]; then
    # Keep the last successful frame. A looping failure does not flash stale data.
    if valid_png "$CACHE/$page.png"; then paint "$CACHE/$page.png" "$flash_mode" || :; fi
    fail "$failure Last successful frame retained; its clock may be old."
  else
    fail "$failure No cached frame yet."
  fi
}

cleanup_cache_fetch() {
  if [ -n "${network_pid:-}" ]; then
    kill "$network_pid" 2>/dev/null || :
    wait "$network_pid" 2>/dev/null || :
  fi
  [ -z "${download:-}" ] || rm -f "$download"
  [ -z "${http_output:-}" ] || rm -f "$http_output"
}

cache_fetch() {
  network_pid= download= http_output=
  trap 'cleanup_cache_fetch; exit 143' HUP INT TERM
  show_page "${1:-current}" cache
  cache_result=$?
  cleanup_cache_fetch
  trap - HUP INT TERM
  return "$cache_result"
}

owned_loop() {
  loop_pid=$1
  case "$loop_pid" in ''|*[!0-9]*) return 1 ;; esac
  kill -0 "$loop_pid" 2>/dev/null || return 1
  if [ -r "/proc/$loop_pid/cmdline" ]; then
    loop_command=$(tr '\000' ' ' < "/proc/$loop_pid/cmdline")
  else
    loop_command=$(ps -p "$loop_pid" -o command= 2>/dev/null || :)
  fi
  case "$loop_command" in *"$SELF loop"*) return 0 ;; *) return 1 ;; esac
}

read_loop_pid() { [ -f "$STATE/loop.lock/pid" ] && cat "$STATE/loop.lock/pid" || :; }
cleanup_loop() {
  if [ -n "${network_pid:-}" ]; then kill "$network_pid" 2>/dev/null || :; wait "$network_pid" 2>/dev/null || :; fi
  if [ -n "${http_output:-}" ]; then rm -f "$http_output"; fi
  if [ -n "${sleep_pid:-}" ]; then kill "$sleep_pid" 2>/dev/null || :; fi
  if [ -n "${wake_pid:-}" ]; then
    if owned_watcher "$wake_pid"; then kill "$wake_pid" 2>/dev/null || :; fi
    wait "$wake_pid" 2>/dev/null || :
  fi
  if [ -n "${download:-}" ]; then rm -f "$download"; fi
  if [ "$(read_loop_pid)" = "$$" ]; then rm -f "$STATE/loop.lock/pid"; rmdir "$STATE/loop.lock" 2>/dev/null || :; fi
}

request_wake_refresh() {
  wake_requested=1
  if [ -n "${network_pid:-}" ]; then kill "$network_pid" 2>/dev/null || :; fi
  if [ -n "${sleep_pid:-}" ]; then kill "$sleep_pid" 2>/dev/null || :; fi
}

owned_watcher() {
  case "$1" in ''|*[!0-9]*) return 1 ;; esac
  kill -0 "$1" 2>/dev/null || return 1
  if [ -r "/proc/$1/cmdline" ]; then watcher_command=$(tr '\000' ' ' < "/proc/$1/cmdline");
  else watcher_command=$(ps -p "$1" -o command= 2>/dev/null || :); fi
  case "$watcher_command" in *"$SELF watch-power "*) return 0 ;; *) return 1 ;; esac
}

watch_power() {
  watched_pid=$1
  command -v lipc-wait-event >/dev/null 2>&1 || return 0
  wake_dir=$(mktemp -d "${TMPDIR:-/tmp}/papercal-power.XXXXXX") || return 1
  wake_fifo="$wake_dir/events"
  mkfifo "$wake_fifo" || { rmdir "$wake_dir"; return 1; }
  event_pid=
  trap 'if [ -n "$event_pid" ]; then kill "$event_pid" 2>/dev/null || :; wait "$event_pid" 2>/dev/null || :; fi; rm -f "$wake_fifo"; rmdir "$wake_dir" 2>/dev/null || :' EXIT
  trap 'exit 0' HUP INT TERM
  # Keep one subscription for the whole run: wake events often arrive in a burst.
  lipc-wait-event -m -s 0 com.lab126.powerd '*' > "$wake_fifo" 2>> "$STATE/wake-errors.log" &
  event_pid=$!
  while IFS= read -r power_event; do
    owned_loop "$watched_pid" || break
    case "$power_event" in
      *goingToScreenSaver*|*readyToSuspend*|*outOfScreenSaver*|*exitingScreenSaver*|*wakeupFromSuspend*)
        printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$power_event" >> "$STATE/power-events.log" ;;
    esac
    case "$power_event" in
      *outOfScreenSaver*|*exitingScreenSaver*|*wakeupFromSuspend*)
        printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$power_event" > "$STATE/last-wake-event.txt"
        kill -USR1 "$watched_pid" 2>/dev/null || :
        report_diag wake 0 ;;
    esac
  done < "$wake_fifo"
}

restore_cached_page() {
  # Repaint even if Wi-Fi has not reconnected yet. Never relabel cache as current.
  if valid_png "$CACHE/current.png"; then
    if paint "$CACHE/current.png" flash; then
      note 'Wake: restored last successful frame; refreshing data.'
      report_diag repaint 0
    else
      fail "Wake: cache repaint failed (FBInk=$paint_result)."
      report_diag repaint "$paint_result"
    fi
  fi
}

run_loop() {
  load_config || return 1
  if ! mkdir "$STATE/loop.lock" 2>/dev/null; then
    # Another new process may have made the directory but not written its PID yet.
    # Let that short critical section finish before considering the lock stale.
    [ -f "$STATE/loop.lock/pid" ] || sleep 1
    existing_pid=$(read_loop_pid)
    if owned_loop "$existing_pid"; then fail 'Auto refresh is already running.'; return 1; fi
    # Only remove our own stale lock files. Other state and cache are retained.
    rm -f "$STATE/loop.lock/pid"; rmdir "$STATE/loop.lock" 2>/dev/null || { fail 'Refresh lock needs inspection.'; return 1; }
    mkdir "$STATE/loop.lock" || return 1
  fi
  printf '%s\n' "$$" > "$STATE/loop.lock/pid"
  trap 'cleanup_loop' EXIT
  trap 'exit 0' HUP INT TERM
  trap 'request_wake_refresh' USR1
  wake_requested=0
  wake_pid=
  if command -v lipc-wait-event >/dev/null 2>&1; then
    "$SELF" watch-power "$$" >> "$STATE/wake.log" 2>&1 &
    wake_pid=$!
  fi
  frame_count=0
  while :; do
    if [ "$wake_requested" -eq 1 ]; then
      wake_requested=0
      # Kindle's screen-saver teardown can finish after the first wake event.
      restore_cached_page
      sleep 2
      restore_cached_page
    fi
    if [ $((frame_count % 10)) -eq 0 ]; then refresh_mode=flash; else refresh_mode=normal; fi
    show_page current "$refresh_mode" || :
    frame_count=$((frame_count + 1))
    [ "$wake_requested" -eq 0 ] || continue
    sleep "$POLL_SECONDS" &
    sleep_pid=$!
    # wait is interruptible, so Stop does not wait out a full polling interval.
    wait "$sleep_pid" || :
    sleep_pid=
  done
}

start_loop() {
  load_config || return 1
  existing_pid=$(read_loop_pid)
  if owned_loop "$existing_pid"; then note 'Auto refresh is already running.'; return 0; fi
  nohup "$SELF" loop >/dev/null 2>&1 &
  spawned_pid=$!
  sleep 1
  if owned_loop "$spawned_pid"; then
    note 'Auto refresh started.'
  elif owned_loop "$(read_loop_pid)"; then
    note 'Auto refresh is already running.'
  else
    fail 'Auto refresh could not start; inspect state/last-status.txt.'; return 1
  fi
}

stop_loop() {
  existing_pid=$(read_loop_pid)
  if owned_loop "$existing_pid"; then
    kill "$existing_pid" 2>/dev/null || { fail 'Cannot stop the owned refresh process.'; return 1; }
    note 'Auto refresh stop requested. Kindle GUI and power settings were not changed.'
  else
    note 'Auto refresh is not running.'
  fi
}

status() {
  existing_pid=$(read_loop_pid)
  if owned_loop "$existing_pid"; then say 'Auto refresh: running'; else say 'Auto refresh: stopped'; fi
  [ ! -f "$STATE/last-status.txt" ] || cat "$STATE/last-status.txt"
  for cached_page in current weather work; do
    if [ -f "$CACHE/$cached_page.updated-at.txt" ]; then
      printf 'Cache %s updated: ' "$cached_page"; cat "$CACHE/$cached_page.updated-at.txt"
    fi
  done
}

probe() {
  load_config || return 1
  probe_temp=$(mktemp "$STATE/.probe.XXXXXX") || return 1
  {
    say 'Papercal Dashboard device report (no token or account identifiers)'
    say "UTC: $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
    say "Kernel: $(uname -sr)"
    say "FBInk: $FBINK_PATH"
    framebuffer_report
    say "Configured poll seconds: $POLL_SECONDS"
    status
  } > "$probe_temp"
  mv -f "$probe_temp" "$STATE/device-report.txt" || return 1
  chmod 600 "$STATE/device-report.txt" 2>/dev/null || :
  cat "$STATE/device-report.txt"
}

framebuffer_report() {
  # The device's FBInk 1.25.0 --eval exits 139; sysfs works without that query.
  for field in virtual_size bits_per_pixel rotate stride; do
    if [ -r "/sys/class/graphics/fb0/$field" ]; then
      printf 'Framebuffer %s: ' "$field"; cat "/sys/class/graphics/fb0/$field"
    fi
  done
}

foreground_loop() {
  # Scriptlets must retain the foreground child or their launcher restores the GUI.
  previous_pid=$(read_loop_pid)
  if owned_loop "$previous_pid"; then
    stop_loop >/dev/null 2>&1
    stop_wait=0
    while owned_loop "$previous_pid"; do
      stop_wait=$((stop_wait + 1))
      [ "$stop_wait" -lt 5 ] || { fail 'Existing refresh process has not stopped.'; return 1; }
      sleep 1
    done
  fi
  probe > "$STATE/start-report.txt" 2>&1 || return 1
  # Avoid console rendering over the PNG; keep logs private and inspectable.
  exec "$SELF" loop >> "$STATE/run.log" 2>&1
}

browser_launch() {
  browser_page=${1:-current}
  case "$browser_page" in current|weather|work) ;; *) fail 'Unknown page.'; return 1 ;; esac
  if [ -x "$SELF_DIR/native.sh" ]; then "$SELF_DIR/native.sh" stop || return 1; fi
  load_config browser || return 1
  command -v lipc-set-prop >/dev/null 2>&1 || { fail 'Kindle application launcher not found.'; return 1; }
  previous_pid=$(read_loop_pid)
  if owned_loop "$previous_pid"; then
    stop_loop >/dev/null 2>&1
    stop_wait=0
    while owned_loop "$previous_pid"; do
      stop_wait=$((stop_wait + 1))
      [ "$stop_wait" -lt 35 ] || { fail 'Old display process is still running; return Home and reopen.'; return 1; }
      sleep 1
    done
  fi
  command -v nohup >/dev/null 2>&1 || { fail 'nohup is required for a safe browser handoff.'; return 1; }
  : > "$STATE/browser-lifecycle.log"
  # SH_Integration calls appmgr stop + xrefresh when this foreground child exits.
  # Let that cleanup finish BEFORE asking appmgr to switch to the browser. This
  # helper owns no window and must not keep the Scriptlet foreground app alive.
  nohup "$SELF" browser-handoff "$browser_page" "$$" < /dev/null > "$STATE/browser-launch.log" 2>&1 &
  note 'Browser handoff queued; the launcher will close before the browser opens.'
}

browser_event() {
  printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" >> "$STATE/browser-lifecycle.log"
}

browser_system_log() {
  # Local, bounded diagnostics only; never include request URLs or auth codes.
  [ -r /var/log/messages ] || return 0
  tail -n 1200 /var/log/messages |
    grep -Ei 'appmgrd|browser|shell_integration|out of memory|killed process|segfault' |
    sed 's/https[^ ]*/<url>/g; s/[a-f0-9]\{64\}/<redacted>/g' |
    tail -n 200 >> "$STATE/browser-system.log"
}

browser_diagnostics() {
  # Enabled once over USB for this incident; expired flags do nothing. No
  # persistent service, restart loop, power policy change, or remote log upload.
  [ -f "$STATE/browser-diagnostic-session" ] || return 0
  diag_deadline=$(cat "$STATE/browser-diagnostic-session")
  rm -f "$STATE/browser-diagnostic-session"
  case "$diag_deadline" in ''|*[!0-9]*) return 0 ;; esac
  diag_now=$(date -u '+%s')
  [ "${#diag_deadline}" -le 10 ] && [ "$diag_deadline" -gt "$diag_now" ] &&
    [ "$diag_deadline" -le $((diag_now + 7200)) ] || return 0
  : > "$STATE/browser-system.log"
  browser_system_log
  if command -v sqlite3 >/dev/null 2>&1 && [ -r /var/local/appreg.db ]; then
    sqlite3 /var/local/appreg.db "SELECT handlerId,name,value FROM properties WHERE handlerId IN ('com.lab126.browser','tech.hackerdude.shell_integration.launcher');" > "$STATE/browser-app-properties.log" 2>&1 || :
  fi
  diag_count=0
  while [ "$diag_count" -lt 36 ]; do
    browser_event diagnostic-sample
    # One awk process per sample avoids adding load to the low-memory Kindle.
    awk '/^Name:/ {keep=($2 ~ /browser|chromium|appmgrd|launcher/)}
      keep && /^(Name|Pid|PPid|VmRSS|Threads):/ {printf "%s ", $0}
      keep && /^Threads:/ {print ""}' /proc/[0-9]*/status >> "$STATE/browser-lifecycle.log" 2>/dev/null || :
    awk '/^(MemFree|MemAvailable|SwapFree):/' /proc/meminfo >> "$STATE/browser-lifecycle.log" 2>/dev/null || :
    diag_count=$((diag_count + 1))
    sleep 5
  done
  browser_system_log
  browser_event diagnostic-finished
}

browser_handoff() {
  browser_page=${1:-current}; caller_pid=${2:-}
  case "$browser_page" in current|weather|work) ;; *) fail 'Unknown page.'; return 1 ;; esac
  case "$caller_pid" in ''|*[!0-9]*) fail 'Missing handoff caller.'; return 1 ;; esac
  [ "${#caller_pid}" -le 10 ] && [ "$caller_pid" -gt 1 ] || return 1
  release_wait=0
  while kill -0 "$caller_pid" 2>/dev/null; do
    release_wait=$((release_wait + 1))
    [ "$release_wait" -le 10 ] || { browser_event launcher-did-not-release; return 1; }
    sleep 1
  done
  browser_event launcher-released
  # The launcher checks waitpid once a second, then stops its app + repaints.
  sleep 3
  load_config browser || return 1
  pair_file=$(mktemp "$STATE/.browser-pair.XXXXXX") || return 1
  if ! printf 'url = "%s/api/device/browser-link"\nheader = "Authorization: Bearer %s"\n' "$DASHBOARD_URL" "$DEVICE_TOKEN" |
    curl --config - --request POST --header 'Content-Type: application/json' --data '{}' --fail --silent --connect-timeout 10 --max-time 20 --output "$pair_file" 2>/dev/null; then
    rm -f "$pair_file"; fail 'Browser connection failed; check Wi-Fi and reopen.'; return 1
  fi
  pair_code=$(sed -n 's/.*kindle\.html#pair=\([a-f0-9]\{64\}\)".*/\1/p' "$pair_file")
  rm -f "$pair_file"
  case "$pair_code" in ''|*[!0-9a-f]*) fail 'Invalid browser connection response.'; return 1 ;; esac
  [ "${#pair_code}" -eq 64 ] || { fail 'Invalid browser connection code.'; return 1; }
  # Only a one-use, five-minute connection code reaches the native app URI.
  # The long-lived device token stays in curl stdin; it is never in the URI.
  browser_uri="app://com.lab126.browser?url=https%3A%2F%2Fdashboard.example.com%2Fkindle.html%3Fpage%3D$browser_page%23pair%3D$pair_code"
  printf '%s mode=browser page=%s\n' "$RUNTIME_VERSION" "$browser_page" > "$STATE/runtime-version.txt"
  browser_event browser-open-requested
  if lipc-set-prop com.lab126.appmgrd start "$browser_uri"; then
    pair_code= browser_uri=
    browser_event browser-opened
    note 'Dashboard opened in stock browser; use its menu to return Home.'
    browser_diagnostics
  else
    pair_code= browser_uri=
    fail 'Stock browser could not open; inspect browser-launch.log.'; return 1
  fi
}

return_home() {
  if [ -x "$SELF_DIR/native.sh" ]; then "$SELF_DIR/native.sh" stop || return 1; fi
  stop_loop >/dev/null 2>&1 || return 1
  command -v lipc-set-prop >/dev/null 2>&1 || { fail 'Kindle application launcher not found.'; return 1; }
  lipc-set-prop com.lab126.appmgrd start app://com.lab126.booklet.home > "$STATE/home-launch.log" 2>&1
}

bootstrap_probe() {
  # Initial device report works before account/configuration setup.
  probe_temp=$(mktemp "$STATE/.bootstrap.XXXXXX") || return 1
  bootstrap_fbink=
  for candidate in "$BASE/bin/fbink" /mnt/us/libkh/bin/fbink /mnt/us/bin/fbink /mnt/us/extensions/FBInk/bin/fbink /mnt/us/koreader/fbink; do
    if [ -x "$candidate" ]; then bootstrap_fbink=$candidate; break; fi
  done
  if [ -z "$bootstrap_fbink" ]; then bootstrap_fbink=$(command -v fbink 2>/dev/null || :); fi
  {
    say 'Papercal initial device report (no account or token)'
    say "UTC: $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
    say "Kernel: $(uname -sr)"
    say "Architecture: $(uname -m)"
    if [ -r /mnt/us/system/version.txt ]; then cat /mnt/us/system/version.txt; say ''; fi
    say "FBInk: ${bootstrap_fbink:-not found}"
    if [ -n "$bootstrap_fbink" ]; then
      framebuffer_report
      "$bootstrap_fbink" --help 2>&1
    fi
    if command -v curl >/dev/null 2>&1; then
      curl --version
      bootstrap_health=$(mktemp "$STATE/.health.XXXXXX")
      if [ -n "$bootstrap_health" ]; then
        bootstrap_code=$(curl --silent --show-error --connect-timeout 10 --max-time 20 --output "$bootstrap_health" --write-out '%{http_code}' 'https://dashboard.example.com/api/health' 2>&1)
        say "HTTPS health: $bootstrap_code"
        rm -f "$bootstrap_health"
      fi
    else
      say 'curl: not found'
    fi
    if [ -n "$bootstrap_fbink" ] && valid_png "$BASE/preview/weather.png"; then
      "$bootstrap_fbink" --quiet --flash --img "$BASE/preview/weather.png" --image 'w=-2,h=-2,halign=CENTER,valign=CENTER' --wait 2>&1
      say "Local PNG display exit: $?"
    fi
    say 'Report complete. Current screen may be a prepared preview with an earlier clock.'
  } > "$probe_temp"
  mv -f "$probe_temp" "$STATE/device-report.txt" || return 1
  chmod 600 "$STATE/device-report.txt" 2>/dev/null || :
  cat "$STATE/device-report.txt"
}

case "${1:-status}" in
  start|native)
    "$SELF_DIR/native.sh" run "${2:-current}"; native_result=$?
    case "$native_result" in
      0|143) exit "$native_result" ;;
      42) native_page=$(cat "$STATE/native-viewer/page" 2>/dev/null || :)
        case "$native_page" in current|weather|work) ;; *) native_page=current ;; esac
        browser_launch "$native_page" ;;
      *) note 'Native viewer unavailable; opening browser backup.'; browser_launch "${2:-current}" ;;
    esac ;;
  browser) browser_launch "${2:-current}" ;;
  browser-handoff) browser_handoff "${2:-current}" "${3:-}" ;;
  start-fbink) start_loop ;;
  home) return_home ;;
  stop) "$SELF_DIR/native.sh" stop && stop_loop ;;
  stop-fbink) stop_loop ;;
  loop) run_loop ;;
  foreground) foreground_loop ;;
  watch-power) watch_power "${2:-}" ;;
  show) show_page "${2:-current}" flash ;;
  cache) cache_fetch "${2:-current}" ;;
  status) status ;;
  probe) probe ;;
  bootstrap) bootstrap_probe ;;
  *) say 'Usage: dashboard.sh start|stop|status|probe|bootstrap|foreground|show [current|weather|work]' >&2; exit 2 ;;
esac

# Sourced by scripts/test-isolated.sh and scripts/demo-review.sh.
# Only what the tools need. Anything else in the caller's environment, such as a real API key, stays out.
clean() {
  local keep=() name
  for name in PATH HOME USERPROFILE SYSTEMROOT COMSPEC TEMP TMP TMPDIR LOCALAPPDATA APPDATA PATHEXT LANG; do
    if [ -n "${!name:-}" ]; then keep+=("$name=${!name}"); fi
  done
  env -i "${keep[@]}" CRIMENET_SKIP_DOTENV=true NEXT_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 \
    HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 NO_PROXY=localhost,127.0.0.1 "$@"
}

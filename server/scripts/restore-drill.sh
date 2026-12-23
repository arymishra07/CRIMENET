#!/bin/bash
# The drill moved: it needs its own compose file and both services. Kept for anyone who still calls it here.
exec bash "$(dirname "$0")/../../scripts/restore-drill.sh" "$@"

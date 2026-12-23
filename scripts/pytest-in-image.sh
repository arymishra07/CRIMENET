#!/bin/sh
# Runs inside a service image, started by scripts/test-isolated.sh without a network.
# /work is this checkout's service folder (read only), /extra holds pytest.
set -eu
if ! diff -q --strip-trailing-cr /app/requirements.txt /work/requirements.txt > /dev/null; then
  echo "This image was built from other requirements than the checkout has. Build it again first."
  exit 1
fi
mkdir /tmp/run
cp -r /work/. /tmp/run
# Model files are part of the image, not of the repository.
if [ -d /app/models ]; then
  mkdir -p /tmp/run/models
  cp -r /app/models/. /tmp/run/models
fi
cd /tmp/run
if ! python -c "import pytest, httpx" 2>/dev/null; then
  export PYTHONPATH=/extra
fi
exec python -m pytest -q -rs -p no:cacheprovider

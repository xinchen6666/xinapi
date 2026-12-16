#!/bin/sh
set -eu
umask 077
: "${XINAPI_CPR_INITIAL_PASSWORD:?}"
# Render the initial password and optional pool size into the private runtime file.
# Store credentials arrive separately through the CPR password inputs.
awk '
  BEGIN {
    pool=ENVIRON["XINAPI_CPR_POOL_MAX_CONNECTIONS"]
    if (pool != "" && pool !~ /^[1-9][0-9]*$/) exit 2
  }
  /^store:[[:space:]]*$/ && pool != "" {
    print
    print "  pool: {max_connections: " pool "}"
    stores++
    next
  }
  /^  default_password:/ {
    value=ENVIRON["XINAPI_CPR_INITIAL_PASSWORD"]
    if (value !~ /^[0-9a-f]+$/ || length(value) < 24) exit 2
    print "  default_password: \047" value "\047"; seen++; next
  }
  { print }
  END { if (seen != 1 || (pool != "" && stores != 1)) exit 2 }
' /etc/xinapi/cpr-template.yaml > /app/deploy/config.yaml
unset XINAPI_CPR_INITIAL_PASSWORD
exec /app/bin/codex-proxy-rs

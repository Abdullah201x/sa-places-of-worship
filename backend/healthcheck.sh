#!/bin/bash
# Use Bash builtins so each Docker probe avoids starting a Python interpreter.
set -eu
exec 3<>/dev/tcp/127.0.0.1/8010
printf 'GET /api/healthz HTTP/1.0\r\nHost: 127.0.0.1:8010\r\n\r\n' >&3
read -r -t 4 protocol status reason <&3
[[ $protocol == HTTP/1.[01] && $status == 200 ]]

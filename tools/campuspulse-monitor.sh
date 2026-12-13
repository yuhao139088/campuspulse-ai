#!/bin/bash
set -eu
export PATH=/usr/local/bin:/usr/bin:/usr/sbin:/bin:/sbin
umask 077
state=/run/campuspulse-monitor
problem=''
curl -fsS --max-time 12 http://127.0.0.1:3100/api/health -o /dev/null || problem='site or dependency unavailable'
if ! find /var/backups/campuspulse -mindepth 2 -maxdepth 2 -name VERIFIED -type f -mmin -1560 -print -quit | grep -q VERIFIED; then
  problem="$problem backup overdue"
fi
if [ -n "$problem" ]; then
  logger -p user.err -t campuspulse "$problem"
  printf '%s %s\n' "$(date -Is)" "$problem" > "$state"
  exit 1
fi
if [ -s "$state" ]; then logger -t campuspulse 'Monitoring recovered'; fi
: > "$state"

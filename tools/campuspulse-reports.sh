#!/bin/bash
set -euo pipefail
export PATH=/usr/local/bin:/usr/bin:/usr/sbin:/bin:/sbin
umask 077
exec 9>/run/lock/campuspulse-reports.lock
flock -n 9 || exit 0
source /etc/campuspulse/app.env
: "${REPORT_CRON_SECRET:?missing report scheduler key}"
# Keep the bearer value out of process listings.
printf 'Authorization: Bearer %s\n' "$REPORT_CRON_SECRET" |
  curl -fsS --max-time 240 --header @- -X POST http://127.0.0.1:3100/internal/report-runs -o /dev/null ||
  { logger -p user.err -t campuspulse 'Scheduled report run failed. Check the report schedule panel.'; exit 1; }

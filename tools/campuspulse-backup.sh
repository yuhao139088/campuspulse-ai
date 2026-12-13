#!/bin/bash
# Run as root from cron. No application downtime. Never rotate unverified snapshots.
set -euo pipefail
export PATH=/usr/local/bin:/usr/bin:/usr/sbin:/bin:/sbin
umask 077
root=/var/backups/campuspulse
mkdir -p "$root"
exec 9>/run/lock/campuspulse-release.lock
flock -w 900 9
backup=$(mktemp -d "$root/.partial-XXXXXXXX")
trap 'logger -p user.err -t campuspulse "Backup failed before verification: $backup"; exit 1' ERR
set -a
source /etc/campuspulse/app.env
set +a
cd "$backup"
snapshot_keys() {
  /usr/sbin/runuser -u postgres -- psql -XAtq -v ON_ERROR_STOP=1 campuspulse <<'SQL'
SELECT coalesce(json_agg(key ORDER BY key), '[]'::json) FROM (
  SELECT "objectKey" AS key FROM "Dataset"
  UNION SELECT dataset->>'objectKey' FROM "DatasetTrash"
) AS all_files WHERE key IS NOT NULL;
SQL
}
snapshot_keys > keys.json
/usr/sbin/runuser -u postgres -- pg_dump -Fc campuspulse > database.dump
test -s database.dump
pg_restore --exit-on-error --file=/dev/null database.dump
export NODE_PATH="/opt/campuspulse/releases/$(cat /etc/campuspulse/current-release.txt)/node_modules"
node /usr/local/sbin/campuspulse-objects.cjs
snapshot_keys > keys-after.json
cmp keys.json keys-after.json
cp /etc/campuspulse/app.env /etc/campuspulse/garage.toml .
curl --retry 3 --retry-delay 2 --max-time 12 --retry-all-errors -fsS http://127.0.0.1:3100/api/health > health.json
sha256sum database.dump app.env garage.toml keys.json objects.json health.json > SHA256SUMS
sha256sum -c SHA256SUMS
touch VERIFIED
dest="$root/$(date +%Y%m%d-%H%M%S)"
mv -T "$backup" "$dest"
echo "Verified $dest"
# Only our verified timestamped directories, never manual or failed snapshots.
find "$root" -regextype posix-extended -mindepth 1 -maxdepth 1 -type d -regex '.*/[0-9]{8}-[0-9]{6}' -mtime +14 -exec test -f '{}/VERIFIED' \; -exec rm -rf -- {} +
trap - ERR

#!/usr/bin/env bash
# Sets up Tim's Hub next to BrickRadar on the same Ubuntu server. Safe to run again.
# Usage:  sudo bash setup.sh            (BrickRadar's own setup handles Caddy, HTTPS and the login)
set -euo pipefail
REPO=UndeadUA/tims-hub; BRANCH="${HUB_BRANCH:-main}"; USER_=timshub; HOME_=/opt/timshub; APP=$HOME_/app; DATA=/var/lib/timshub

echo "== packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q git python3-venv curl openssh-client

echo "== user and folders"
id -u $USER_ >/dev/null 2>&1 || useradd -r -m -d $HOME_ -s /usr/sbin/nologin $USER_
install -d -o $USER_ -g $USER_ -m 750 $HOME_
install -d -o $USER_ -g $USER_ -m 700 $DATA $HOME_/.ssh
as() { runuser -u $USER_ -- env HOME=$HOME_ GIT_TERMINAL_PROMPT=0 PATH=/usr/bin:/bin "$@"; }
cd /

echo "== key for reading the repo once it is private (read-only)"
[ -f $HOME_/.ssh/id_ed25519 ] || as ssh-keygen -q -t ed25519 -N "" -C "tims-hub server" -f $HOME_/.ssh/id_ed25519
# From https://api.github.com/meta
echo "github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl" > $HOME_/.ssh/known_hosts
chown $USER_:$USER_ $HOME_/.ssh/known_hosts

echo "== code"
if [ ! -d $APP/.git ]; then
  as git clone -q --branch "$BRANCH" "git@github.com:$REPO.git" $APP 2>/dev/null \
    || as git clone -q --branch "$BRANCH" "https://github.com/$REPO.git" $APP
fi
[ -x $HOME_/venv/bin/python ] || as python3 -m venv $HOME_/venv
as $HOME_/venv/bin/pip install -q "flask>=3,<4" "waitress>=3,<4"

echo "== services"
cat > /etc/systemd/system/timshub.service <<UNIT
[Unit]
Description=Tim's Hub
After=network-online.target
[Service]
User=$USER_
WorkingDirectory=$APP
Environment=HUB_DATA=$DATA
Environment=TZ=Europe/Berlin
Environment=PYTHONDONTWRITEBYTECODE=1
ExecStart=$HOME_/venv/bin/python server/app.py
Restart=always
RestartSec=5
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
ReadWritePaths=$DATA
MemoryMax=512M
[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/systemd/system/timshub-backup.service <<UNIT
[Unit]
Description=Daily copy of the Tim's Hub database
[Service]
Type=oneshot
User=$USER_
WorkingDirectory=$APP
Environment=HUB_DATA=$DATA
Environment=TZ=Europe/Berlin
Environment=PYTHONDONTWRITEBYTECODE=1
UMask=0077
ExecStart=$HOME_/venv/bin/python server/app.py backup
UNIT
cat > /etc/systemd/system/timshub-backup.timer <<UNIT
[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true
[Install]
WantedBy=timers.target
UNIT

# Whatever is merged into the branch goes live within five minutes. If the new version doesn't start, the old one comes back.
cat > /usr/local/sbin/timshub-update <<UPD
#!/usr/bin/env bash
set -euo pipefail; cd /
as() { runuser -u $USER_ -- env HOME=$HOME_ GIT_TERMINAL_PROMPT=0 PATH=/usr/bin:/bin git -C $APP "\$@"; }
as fetch -q "git@github.com:$REPO.git" "$BRANCH" 2>/dev/null || as fetch -q "https://github.com/$REPO.git" "$BRANCH"
old=\$(as rev-parse HEAD); new=\$(as rev-parse FETCH_HEAD)
[ "\$old" != "\$new" ] || exit 0
[ "\$(cat $HOME_/.bad-version 2>/dev/null)" != "\$new" ] || exit 0
systemctl start timshub-backup.service || true
as reset -q --hard "\$new"
systemctl restart timshub
for i in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1; curl -fsS -o /dev/null http://127.0.0.1:8770/hub/server.js 2>/dev/null && { echo "now running \$new"; exit 0; }
done
echo "\$new didn't start, going back to \$old" >&2
echo "\$new" > $HOME_/.bad-version
as reset -q --hard "\$old"; systemctl restart timshub; exit 1
UPD
chmod 755 /usr/local/sbin/timshub-update
cat > /etc/systemd/system/timshub-update.service <<UNIT
[Unit]
Description=Take the newest Tim's Hub from GitHub
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/timshub-update
UNIT
cat > /etc/systemd/system/timshub-update.timer <<UNIT
[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable -q --now timshub.service timshub-backup.timer timshub-update.timer
systemctl restart timshub

for i in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1; curl -fsS -o /dev/null http://127.0.0.1:8770/hub/server.js 2>/dev/null && ok=1 && break
done
[ "${ok:-}" ] || { echo "The hub didn't start. See: journalctl -u timshub -n 50" >&2; exit 1; }
echo
echo "DONE. The hub answers on 127.0.0.1:8770 under /hub/."
echo "Before the repo is made private, add this key at https://github.com/$REPO/settings/keys/new"
echo "(leave 'Allow write access' off):"
cat $HOME_/.ssh/id_ed25519.pub

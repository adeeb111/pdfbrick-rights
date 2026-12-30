#!/usr/bin/env bash
# Installs the server as the README says, on a throwaway Linux computer, and checks it: health, a backup by itself, and
# starting again after it is killed. It changes the computer it runs on: for GitHub's machines only.
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "Only on GitHub's machines."; exit 1; }
sudo install -m 755 "$(readlink -f "$(command -v node)")" /usr/bin/node
sudo useradd --system --home-dir /var/lib/pdfbrick-rights --shell /usr/sbin/nologin pdfbrick-rights
sudo mkdir -p /opt/pdfbrick-rights && sudo cp -r package.json rights.mjs src page vendor /opt/pdfbrick-rights/
sudo install -d -o pdfbrick-rights -g pdfbrick-rights -m 700 /var/lib/pdfbrick-rights /var/backups/pdfbrick-rights
sudo install -d -g pdfbrick-rights -m 750 /etc/pdfbrick-rights
echo 'a long test passphrase' | sudo tee /etc/pdfbrick-rights/passphrase > /dev/null
printf 'RIGHTS_BACKUP_DIR=/var/backups/pdfbrick-rights\nRIGHTS_BACKUP_PASSFILE=/etc/pdfbrick-rights/passphrase\n' | sudo tee /etc/pdfbrick-rights/settings > /dev/null
sudo sh -c 'chgrp pdfbrick-rights /etc/pdfbrick-rights/* && chmod 640 /etc/pdfbrick-rights/*'
sudo cp deploy/pdfbrick-rights.service /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/pdfbrick-rights.service
echo 'test-only-password' | sudo -u pdfbrick-rights env RIGHTS_DATA=/var/lib/pdfbrick-rights /usr/bin/node /opt/pdfbrick-rights/rights.mjs add-admin Root
sudo systemctl daemon-reload && sudo systemctl enable --now pdfbrick-rights
trap 'sudo journalctl -u pdfbrick-rights --no-pager | tail -40' EXIT
well() { for _ in $(seq 30); do curl -fs http://127.0.0.1:8750/api/health > /dev/null && return 0; sleep 1; done; return 1; }
well
for _ in $(seq 60); do sudo sh -c 'ls /var/backups/pdfbrick-rights/*.bak' 2> /dev/null && break; sleep 1; done
F=$(sudo sh -c 'ls /var/backups/pdfbrick-rights/*.bak')
echo 'a long test passphrase' | sudo -u pdfbrick-rights /usr/bin/node /opt/pdfbrick-rights/rights.mjs check-backup "$F"
P=$(systemctl show -p MainPID --value pdfbrick-rights); sudo kill -9 "$P"; sleep 4; well
[ "$(systemctl show -p MainPID --value pdfbrick-rights)" != "$P" ]
grep VmRSS "/proc/$(systemctl show -p MainPID --value pdfbrick-rights)/status"
systemd-analyze security pdfbrick-rights --no-pager | tail -1

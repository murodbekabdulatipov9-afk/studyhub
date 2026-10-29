#!/usr/bin/env bash
# ==========================================================================
# StudyHub — birinchi tayyorgarlik skripti (VPS serverda bajariladi)
# --------------------------------------------------------------------------
# Nima qiladi:
#   1) Perl, nginx o'rnatadi
#   2) "studyhub" foydalanuvchisi va /opt/studyhub papkasini tayyorlaydi
#   3) systemd xizmatini o'rnatib, serverni doimiy ishga tushiradi
#   4) nginx ni StudyHub'ga ulaydi
#
# Ishlatish (serverda, kod /opt/studyhub ichida bo'lgach):
#   sudo bash deploy/setup.sh
#
# DIQQAT: bu skript .env faylini o'zi yaratmaydi — parolni siz qo'ysiz.
# ==========================================================================
set -euo pipefail

APP_DIR=/opt/studyhub
APP_USER=studyhub

if [[ $EUID -ne 0 ]]; then
  echo "XATO: bu skriptni sudo bilan ishga tushiring:  sudo bash deploy/setup.sh"
  exit 1
fi

if [[ ! -f "$APP_DIR/server.pl" ]]; then
  echo "XATO: $APP_DIR/server.pl topilmadi."
  echo "Avval kodni shu papkaga qo'ying (DEPLOY.md 3-qadam)."
  exit 1
fi

echo "==> 1/4 Paketlar o'rnatilmoqda (perl, nginx)..."
apt-get update -y
apt-get install -y perl nginx ca-certificates curl

echo "==> 2/4 '$APP_USER' foydalanuvchisi tayyorlanmoqda..."
id -u "$APP_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$APP_USER"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

echo "==> 3/4 systemd xizmati o'rnatilmoqda..."
cp "$APP_DIR/deploy/studyhub.service" /etc/systemd/system/studyhub.service
systemctl daemon-reload
systemctl enable --now studyhub

echo "==> 4/4 nginx ulanmoqda..."
cp "$APP_DIR/deploy/nginx.conf" /etc/nginx/sites-available/studyhub
ln -sf /etc/nginx/sites-available/studyhub /etc/nginx/sites-enabled/studyhub
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

echo
echo "Tayyor! Tekshiruv:"
systemctl --no-pager status studyhub | head -5 || true
curl -s -o /dev/null -w "Sayt HTTP holati: %{http_code}\n" http://127.0.0.1/ || true
echo
echo "Keyingi qadam — DEPLOY.md dagi 4-qadam: .env faylida admin parolini qo'ying."

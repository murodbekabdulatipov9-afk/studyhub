#!/usr/bin/env bash
# ==========================================================================
# StudyHub — Sites uchun statik fayllarni tayyorlash
# --------------------------------------------------------------------------
# server.pl ochiq statik fayllarni qaysi kengaytmalar bilan berishini
# (%OPEN_EXT) aynan shu ro'yxat nusxalaydi. Maxfiy fayllar (.env,
# server.pl, lib/, private/) shu papkaga HECH QACHON tushmaydi.
#
# Ishlatish:  bash sites/build-assets.sh   (keyin sites/ ichidan deploy)
# ==========================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/sites/public"

FILES=(
  index.html material.html request.html about.html contact.html admin.html
  exam.html exam.js exam.css
  admin.js app.js data.js styles.css
)

rm -rf "$OUT"
mkdir -p "$OUT"
for f in "${FILES[@]}"; do
  cp "$ROOT/$f" "$OUT/$f"
done

echo "Tayyor: $OUT ($(ls -1 "$OUT" | wc -l) ta fayl)"

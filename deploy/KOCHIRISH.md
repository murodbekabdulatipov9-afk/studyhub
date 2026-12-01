# Loyihani boshqa kompyuterga ko'chirish — bosqichma-bosqich

Bu qo'llanma StudyHub'ni **ikkinchi kompyuterda** davom ettirish uchun.
Ikki qism bor: **kod** (Git orqali) va **maxfiy fayllar** (qo'lda, xavfsiz).

Manba repo: `git@github.com:murodbekabdulatipov9-afk/studyhub.git`

---

## 0. Nimani ko'chirish kerakligini bilib oling

| Nima | Qayerda | Ko'chadimi? |
|---|---|---|
| Sayt fayllari (`*.html`, `*.js`, `*.css`) | loyiha papkasi | **Ha** — Git orqali |
| `server.pl`, `lib/` | loyiha papkasi | **Ha** — Git orqali |
| `sites/worker.js` va deploy fayllari | `sites/` | **Ha** — Git orqali |
| `.env` (admin login, sessiya kaliti) | loyiha ildizi | **Yo'q** (`.gitignore`) — qo'lda |
| `.secrets/` (deploy hisobi) | loyiha ildizi | **Yo'q** — qo'lda |
| `private/` (lokal baza + PDFlar) | loyiha ildizi | **Yo'q** — kerak bo'lsa qo'lda |
| `sites/public/` (build natijasi) | `sites/public/` | **Yo'q** — qayta yig'iladi |

Preview'dagi ma'lumot (D1 `EXAMS`, R2 `FILES`) **bulutda** — uni ko'chirish shart emas.

---

## 1. ESKI kompyuter: kodni GitHub'ga yuborish

Hozir repo'da faqat 1 ta eski commit bor, imtihon moduli esa hali commit
qilinmagan. Shuning uchun avval shu kompyuterda:

```bash
cd <loyiha papkasi>

git status                 # nimalar o'zgarganini ko'rish
git add .
git commit -m "Imtihon moduli, natijalar bo'limi va aloqa ma'lumotlari"

git push origin main
```

### Agar `Host key verification failed` chiqsa

```bash
ssh-keyscan github.com >> ~/.ssh/known_hosts
git push origin main
```

### Agar `Permission denied (publickey)` chiqsa

```bash
ssh -T git@github.com      # GitHub'ga kalit ulanganini tekshirish
```

Kalit yo'q bo'lsa:

```bash
ssh-keygen -t ed25519 -C "murodbekabdulatipov9@gmail.com"
cat ~/.ssh/id_ed25519.pub
```

Chiqqan satrni GitHub → **Settings → SSH and GPG keys → New SSH key** ga qo'shing.

**Tekshirish:** GitHub'da repo'da oxirgi commit xabari ko'rinishi kerak.

---

## 2. Maxfiy fayllarni xavfsiz ko'chirish

Bu fayllar GitHub'da **yo'q** va bo'lmasligi kerak:

- `.env` — `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `SESSION_SECRET`
- `.secrets/` — Sites deploy hisobi ma'lumotlari

Usullar (birini tanlang):

1. **Parollar menejeri** (Bitwarden/1Password) — qiymatlarni yozib qo'ying,
   yangi kompyuterda qo'lda kiriting. Eng xavfsizi.
2. **USB xotira** — to'g'ridan-to'g'ri nusxalang, ko'chirib bo'lgach **o'chiring**.
3. **Shifrlangan arxiv** (7-Zip → parol qo'yib) — bulut orqali yuborsangiz ham.

> `.env` va `.secrets/` ni **Google Drive / OneDrive / Telegram / chatga**
> qo'ymang. Ular admin panelga va deploy hisobiga to'liq kirish beradi.

`.env` bo'lmasa yangi kompyuterda admin login ishlamaydi. `.secrets/` bo'lmasa
Sites'ga deploy qilib bo'lmaydi (Preview'dagi saytning o'zi baribir ishlab turadi).

---

## 3. YANGI kompyuter: dasturlarni o'rnatish

| Dastur | Nima uchun | Manba |
|---|---|---|
| **Git** | kodni olish | git-scm.com |
| **Strawberry Perl** | `perl server.pl` (lokal sayt) | strawberryperl.com |
| **Bun** | `sites/test-*.mjs` testlari | bun.sh |
| **Freebuff Desktop** | Sites/Preview bilan ishlash | akkaunt bilan kiriladi |
| 7-Zip (ixtiyoriy) | arxiv ochish | 7-zip.org |

Tekshirish (yangi terminalda):

```bash
git --version
perl -v
bun --version
```

---

## 4. Kodni olish

```bash
cd C:\Users\<ism>\projects        # o'zingizga qulay papka
git clone git@github.com:murodbekabdulatipov9-afk/studyhub.git studyhub
cd studyhub
```

SSH o'rniga HTTPS ishlatsa bo'ladi (parol o'rniga **Personal Access Token**):

```bash
git clone https://github.com/murodbekabdulatipov9-afk/studyhub.git studyhub
```

Keyin `.env` va `.secrets/` ni joyiga qo'ying:

```
studyhub\.env
studyhub\.secrets\...
```

Agar `.env` yo'q bo'lsa, namunadan yasang:

```bash
cp .env.example .env
# so'ng ADMIN_PASSWORD va SESSION_SECRET ni to'ldiring
```

`SESSION_SECRET` kerak bo'lsa: `openssl rand -hex 32`.

---

## 5. Statik fayllarni qayta yig'ish

`sites/public/` Git'da yo'q (u har safar qayta yasaladi):

```bash
bash sites/build-assets.sh
ls -1 sites/public | wc -l        # 13 chiqishi kerak
```

Windows'da `bash` — Git Bash. Skript ishlamasa, `sites/public` papkasini
qo'lda yasab, quyidagi 13 faylni nusxalang:

```
index.html material.html request.html about.html contact.html admin.html
exam.html exam.js exam.css admin.js app.js data.js styles.css
```

---

## 6. Lokal saytni ishga tushirish

```bash
perl server.pl 8080
```

Brauzerda: <http://127.0.0.1:8080/index.html>

- Bosh sahifa va materiallar chiqadi
- <http://127.0.0.1:8080/admin> → `.env` dagi login/parol bilan kirish
- To'xtatish: `Ctrl+C`

Port band bo'lsa: `perl server.pl 8087`.

---

## 7. Testlarni ishga tushirish (o'zgarish kiritgandan keyin)

```bash
bun run sites/test-student-api.mjs    # 65 passed, 0 failed
bun run sites/test-exam-api.mjs       # 122 PASS
```

---

## 8. Preview (jonli sayt) bilan ishlash

1. Freebuff Desktop'ga **o'sha akkaunt** bilan kiring.
2. Yangi papkani (`studyhub`) oching — eski thread papkasini emas.
3. Sayt va uning bazasi akkauntga bog'langan, shuning uchun:
   - Preview: <https://site-0bc1b98184aa43c9a7018e530d9a8a3e.freebuff.page>
   - D1 (`EXAMS`) va R2 (`FILES`) bindinglari joyida turadi
4. Deploy qilishdan oldin: `.secrets/` joyidami va `sites/public` 13 faylmi — tekshiring.
5. **Production'ga deploy qilinmaydi.** Preview'ga deploy — alohida rozilik bilan.

---

## 9. Tekshirish ro'yxati

- [ ] `git log --oneline -1` — oxirgi commit imtihon moduli bilan
- [ ] `ls -a` da `.env` bor
- [ ] `.secrets/` papkasi bor
- [ ] `ls -1 sites/public | wc -l` → **13**
- [ ] `perl server.pl 8080` → bosh sahifa ochiladi
- [ ] `/admin` login ishlaydi
- [ ] `bun run sites/test-student-api.mjs` → 65 passed
- [ ] Freebuff'da Preview sayt ochiladi

---

## 10. Keyingi ishlar (har kuni)

Yangi kompyuterda ish boshlashdan oldin:

```bash
git pull          # boshqa kompyuterdagi o'zgarishlarni olish
```

Ish tugagach:

```bash
git add .
git commit -m "qisqa izoh"
git push
```

Bu ikki kompyuter o'rtasida konflikt bo'lmasligining yagona yo'li.
Fayllarni Drive/USB bilan ikki tomonga ko'chirmang — `conflicted copy`
fayllari paydo bo'ladi.

---

## 11. Ko'chirishdan keyin tozalash

- USB'dagi `.env` / `.secrets` nusxasini o'chiring.
- Vaqtinchalik arxiv (`studyhub-kod.zip`) bo'lsa — o'chiring.
- Loyihadagi `transfer/` papkasi kerak bo'lmaydi (u `.gitignore` da).
- Eski kompyuterda ishlashni davom ettirsangiz ham — avval `git pull`.

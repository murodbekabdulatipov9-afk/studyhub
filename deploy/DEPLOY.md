# StudyHub'ni internetga chiqarish (bosqichma-bosqich)

> **Muhim:** StudyHub — Perl da yozilgan *ishlaydigan server*. Shuning uchun
> u faqat HTML fayl qabul qiladigan bepul xizmatlarga (Vercel, Netlify,
> GitHub Pages) **mos kelmaydi** — ularda admin panel, sessiya va PDF
> saqlash ishlamaydi. To'g'ri yo'l — **kichik Linux server (VPS)**.

Serverda nima bo'ladi:

```
Brauzer → nginx (https, 443) → 127.0.0.1:8080 → server.pl
                                     ├── private/materials.json  (baza)
                                     └── private/uploads/*.pdf   (fayllar)
```

---

## 0-qadam. Nima kerak

| Nima | Kim bajaradi |
|---|---|
| Hosting akkaunti + kichik Linux server | **Siz** (1-qadam) |
| GitHub akkaunti (kodni saqlash uchun, ixtiyoriy) | **Siz** |
| Serverda `.env` fayliga kuchli parol qo'yish | **Siz** |
| Kodni serverga ko'chirish, sozlamalar | **Men** yoki siz (bu hujjatdagi buyruqlar) |
| HTTPS (qulf belgisi) | **Siz** — 7-qamdagi bir buyruq |

---

## 1-qadam. Hostingda akkaunt ochish va server yaratish

**Tavsiya: Kamatera** — 30 kun bepul sinov, sodda boshqaruv paneli.

1. Quyidagi tugma orqali ro'yxatdan o'ting (bepul sinov boshlanadi):

   [Kamatera'ga ro'yxatdan o'tish](https://kamatera.sjv.io/c/7886706/3017924/36439?subId1={grclid})

2. Panel'da **Create New Server** (yangi server yaratish).
3. Tanlang:
   - **Tizim:** Ubuntu 24.04 (yoki 22.04)
   - **O'lcham:** eng arzon — 1 vCPU / 1 GB RAM
   - **Hudud (region):** audience Toshkentdansa **Europe (Frankfurt)** yoki **Asia**
4. Server yaratilgandan keyin ko'rinadi:
   - **IP manzil** — masalan `5.101.123.45`
   - **root parol** yoki **SSH kaliti**

> Bu ma'lumotlarni yozib qo'ying (parollar daftari). **Hech kimga yubormang.**

*Boshqa variantlar:* Hetzner Cloud (Ostoni/EU, ~€4/oy), DigitalOcean ($6/oy),
Oracle Cloud Always Free (karta kerak, bepul). Hammasi bir xil ishlaydi.

**Tugmachani ko'rsatish:**

---

## 2-qadam. Kodni GitHub'ga yuklash (tavsiya etiladi)

Bu keyingi yangilashlarni oson qiladi.

```
git init
git add .
git commit -m "StudyHub: ochiq sayt + admin panel"
git remote add origin https://github.com/<sizning-login>/studyhub.git
git push -u origin main
```

**Tekshiring:** GitHub'da `.env` fayli **yo'q** bo'lishi kerak.
`.gitignore` buni kafolatlaydi, lekin bir marta ko'zdan kechiring.

> GitHub'ni istamasangiz — fayllarni to'g'ridan-to'g'ri serverga ko'chirasiz
> (3-qamdagi `scp` buyrugini ishlating).

---

## 3-qadam. Kodni serverga o'lish

Kompyuteringizda (bu papkada) ochgan terminalingizda:

**GitHub orqali (2-qadam bajarilgan bo'lsa):**
```
ssh root@<SERVER_IP>
apt update && apt install -y git
mkdir -p /opt/studyhub && chown root:root /opt/studyhub
git clone https://github.com/<sizning-login>/studyhub.git /opt/studyhub
```

**Yoki to'g'ridan-to'g'ri (GitHub'siz):**
```
scp -r ./* root@<SERVER_IP>:/opt/studyhub/
ssh root@<SERVER_IP> "chown -R root:root /opt/studyhub"
```

SSH so'rasa — server panelidan olingan **root parol**ni kiriting.

---

## 4-qadam. Serverda `.env` faylini yaratish (PAROL SHU YERDA)

```
ssh root@<SERVER_IP>
cd /opt/studyhub
cp .env.example .env
nano .env        # yoki vi, sizga qulaysi tahrirlagich
```

`.env` ichida `ADMIN_PASSWORD=` dan keyin **kuchli parol** yozing va
`SESSION_SECRET=` ni shu buyruq bilan generatsiya qiling:

```
openssl rand -hex 32
```

Natijani `SESSION_SECRET=` ga qo'ying. Saqlash: `Ctrl+O` → Enter → `Ctrl+X`.

> Bu parolni **GitHub'ga, chatga, Telegramga yozmang.** Faqat shu faylda tursin.

---

## 5-qadam. Bir buyruq bilan sozlash

```
cd /opt/studyhub
sudo bash deploy/setup.sh
```

Skript: Perl + nginx o'rnatadi, `studyhub` foydalanuvchisini yaratadi,
serverni **doimiy** ishga tushiradi (qayta yoqilsa o'zi tiklanadi) va
nginx'ni ulaydi.

---

## 6-qadam. Sayt ochilganini tekshirish

Brauzerda: `http://<SERVER_IP>/`

- Bosh sahifa ochildi, 10 ta material ko'rinadi — **OK**
- `http://<SERVER_IP>/admin` → login ishlaydi — **OK**
- `http://<SERVER_IP>/.env` → **403** bo'lishi kerak (maxfiy fayl yopiq)

Server holati:
```
systemctl status studyhub      # active (running) bo'lishi kerak
journalctl -u studyhub -f      # xatolar shu yerda
```

---

## 7-qadam. HTTPS (qulf belgisi) qo'shish

```
apt install -y certbot python3-certbot-nginx
certbot --nginx -d <sizning-domeningiz>
```

Domen sotib olgan bo'lsangiz (masalan studyhub.uz) — uning DNS'ida
`A` yozuvini server IP'ga yo'naltiring, keyin shu buyruqni baring.
Certbot o'zi HTTPS'ga o'tkazadi va **har 90 kunda avtomatik yangilaydi**.

Domen yo'q bo'lsa — IP bilan ham HTTP'da ishlaydi (qulf bo'lmaydi).

---

## 8-qadam. Keyingi yangilashlar

Kod o'zgarganda serverda:
```
cd /opt/studyhub
git pull
sudo systemctl restart studyhub
```

---

## Xavfsizlik qoidalari (qisqa)

1. `.env` — faqat serverda. GitHub'ga tushmaydi, brauzerdan ochilmaydi (403).
2. Admin amallari serverda tekshiriladi — frontend'da tugma yashirish emas.
3. PDF'lar `private/uploads/` da, nomi tasodifiy, faqat `/files/...` orqali ochiladi.
4. 5 ta noto'g'ri paroldan keyin 10 daqiqa kirish taqiqlanadi.
5. Root parol va `.env` qiymatlarini hech qayerga yozmang.
6. Serverda o'zingizdan boshqa foydalanuvchi yaratmang.

## Muammo chiqsa

| Alomat | Yechim |
|---|---|
| Sayt ochilmaydi (connection refused) | `systemctl status studyhub` va `journalctl -u studyhub -n 50` |
| 502 Bad Gateway | server to'xtagan: `sudo systemctl restart studyhub` |
| PDF yuklanmaydi | `nginx -t` — xato bo'lsa `client_max_body_size` 25m bo'lishini tekshiring |
| "port already in use" | `ss -lntp | grep 8080` — eski jarayonni topib o'chiring |
| Admin kira olmaydim | `.env` dagi parolni tekshiring, keyin `sudo systemctl restart studyhub` |

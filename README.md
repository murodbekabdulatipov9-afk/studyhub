# StudyHub — boshqaruv qo'llanmasi (oddiy o'zbek tilida)

StudyHub — O'zbekiston universitet talabalari uchun o'quv materiallari sayti.
Butunlay **ochiq** (hamma ko'ra oladi), lekin **boshqaruvi faqat sizda**
(admin panel + server tomonidan tekshiriladigan himoya).

> **Muhim:** saytdagi barcha materiallar hozircha **namuna (misol)**.
> Ular haqiqiy yoki tekshirilmagan deb ta'rum qilinmaydi.

---

## 1. Loyihaning fayllari

| Fayl / papka | Nima qiladi |
|---|---|
| `index.html` | Bosh sahifa: qidiruv, fanlar, material kartalari |
| `material.html` | Bitta materialning batafsil sahifasi (`?id=5`) |
| `request.html` | Prezentatsiya/ hujjat so'rov sahifasi |
| `about.html`, `contact.html` | Biz haqimizda va Aloqa |
| `admin.html` + `admin.js` | **Admin panel** (`/admin`) — kirish, qo'shish, tahrirlash, o'chirish |
| `styles.css` | Butun saytning dizayni (oq fon, to'q ko'k ranglar) |
| `data.js` | Namuna ma'lumotlar: 5 ta fan, 10 ta misol material |
| `app.js` | Ochiq sayt mantig'i: qidiruv, filtrlar, mobil menyu |
| `server.pl` | Server: sayt fayllarini ko'rsatadi + API + himoya |
| `lib/Auth.pm` | **Login/sessiya tekshiruvi** (faqat serverda ishlaydi) |
| `lib/Store.pm` | Materiallar bazasi va PDF fayllar bilan ishlash |
| `.env` | **Maxfiy kalitlar** (admin paroli, sessiya kaliti) — GitHub'ga tushmaydi |
| `.env.example` | `.env` namunasi (kalitlarsiz, xavfsiz) |
| `private/` | Bazа (`materials.json`) va yuklangan PDFlar — **hech qachon ochiq emas** |

---

## 2. Saytni kompyuteringizda ishga tushirish

1. Terminalni (command prompt) oching.
2. Papkaga o'ting: `cd studyhub`
3. Quyidagi buyruqni bosing:

```
perl server.pl 8080
```

4. Brauzerda oching: <http://127.0.0.1:8080/index.html>
5. To'xtatish uchun terminalda `Ctrl+C` bosing.

*(Dastur sifatida Perl o'rnatilgan bo'lishi kerak — WinGet yoki strawberryperl.com orqali.)*

---

## 3. Admin panelga kirish (`/admin`)

1. Brauzerda oching: <http://127.0.0.1:8080/admin>
2. Login va parolingizni kiriting.

**Login va parol qayerda?** — papkada `.env` fayli ichida:

```
ADMIN_USERNAME=admin
ADMIN_PASSWORD=...
SESSION_SECRET=...
```

**Parolni o'zgartirish:** `.env` faylini matn tahrirlagichda oching,
`ADMIN_PASSWORD=` dan keyingi qiymatni o'zgartiring va serverni qayta
ishga tushiring. Yangi parolni hech kimga aytmang, GitHub'ga yozmang.

Panel orqali nima qilinadi:
- **+ Yangi material** — sarlavha, fan, tavsif, mavzular va **PDF fayl** qo'shish;
- **Tahrirlash** — ma'lumotni yoki PDFni almashtirish;
- **O'chirish** — materialni (PDF bilan birga) o'chirish.

PDF talablari: faqat `.pdf`, maksimal **10 MB**.

---

## 4. Xavfsizlik — nima himoyalangan

1. **Parollar kodda yo'q.** Ulari faqat `.env` faylida. `.env` brauzerda
   ochilmaydi (server uni spesial ravishda yopadi: 403).
2. **Himoya faqat frontendda emas.** Har bir `POST/PUT/DELETE /api/...`
   so'rovida **server o'zi** sessiya cookie'sini tekshiradi. Cookie'siz
   yozishga urinish → `401 Unauthorized`. Brauzerdagi tugmalarni yashirish
   yetarli emas degan talab shu tariqa bajarilgan.
3. **GitHub himoyasi.** `.gitignore` ichida `.env` va `private/` bor —
   `git add` qilsangiz ham ular GitHub'ga chiqmaydi.
4. **PDF xavfsiz saqlanadi.** Fayllar `private/uploads/` da, nomi
   tasodifiy xash bilan, faqat `/files/<nom>.pdf` orqali ochiladi.
   `private/` papkasiga to'g'ridan-to'g'ri kirish — 403.
5. **Brute-force himoyasi:** 5 ta noto'g'ri paroldan keyin 10 daqiqa
   kirish taqiqlanadi (429).
6. **CSRF himoyasi:** boshqa saytdan yuborilgan so'rovlar rad etiladi (403).
7. Sessiya cookie'si `HttpOnly` — JavaScript uni o'qiy olmaydi.

**Siz qilishingiz kerak bo'lgan yagona narsa:** kuchli parol qo'yish va
uni hech qayerga (chat, GitHub, Telegram) yozmaslik.

---

## 5. GitHub'ga yuklash

```
git init
git add .
git commit -m "StudyHub: ochiq sayt + admin panel"
git remote add origin https://github.com/<sizning-login>/studyhub.git
git push -u origin main
```

Tekshiring: GitHub'da `.env` fayli **yo'q** bo'lishi kerak. Agar tasodifan
chiqqan bo'lsa — darhol o'chiring va `.env` ichidagi parolni yangilang.

---

## 6. Ma'lumotlar bazasi va fayllar uchun yechim: Supabase

**Hozirgi holat** — sayt `private/materials.json` (kichik JSON baza) va
`private/uploads/` (PDF'lar) bilan ishlaydi. Bu mahalliy kompyuterda juda
qulay, lekin **internetga chiqqanda** boshqa kompyuterga ko'chirib bo'lmaydi.
Shu sababli kelajakda **Supabase** (bepul, bulutli PostgreSQL + fayllar
ombori) qo'llash tavsiya etiladi.

### 6.1. Bosqichma-bosqich reja (o'zingiz bajarasiz)

**1-qadam — akkaunt ochish**
1. <https://supabase.com> saytiga kiring → **Sign up** (GitHub yoki email).
2. Bepul (Free) tarifni tanlang.

**2-qadam — yangi loyiha yaratish**
1. Dashboard'da **New project** tugmasi.
2. Loyiha nomi: `studyhub`.
3. Database password — bu Parol bazani **tiklash uchun** kuchli bo'lsin
   (buni yozib qo'ying, bu boshqa parol).
4. Region — O'zbekistondan eng yaqinlari: **Frankfurt (EU)** yoki
   **Singapore**. Foydalanuvchilar Toshkentdansa ikkalasi ham tez ishlaydi.

**3-qadam — kalitlarni olish**
1. Dashboard'da **Project Settings → API** bo'limiga kiring.
2. U yerda ko'rasiz:
   - **Project URL** — masalan `https://xxxx.supabase.co`
   - **anon public** key — brauzerga berishga ruxsat etilgan kalit
   - **service_role** key — **HECH QACHON** brauzerga/yopiq koddan tashqariga
     chiqarmang; faqat server tomonida ishlatiladi (Supabase ham shunday
     ogohlantiradi).
3. Bu ikkala qiymatni GitHub'ga **yozmang**. Hozircha shunchaki joyiga
   yozib qo'ying (parollar daftari).

**4-qadam — jadval yaratish (SQL Editor)**
1. Dashboard'da **SQL Editor** → yangi so'rov.
2. Quyidagi SQL ni joylang va **Run** bosing:

```sql
-- O'quv materiallari jadvali
create table if not exists materials (
  id bigserial primary key,
  title text not null,
  description text not null,
  category text not null,
  type text default 'Hujjat',
  format text default '',
  details text default '',
  topics jsonb default '[]'::jsonb,
  file_path text,              -- PDF fayl yo'li (Storage ichida)
  sample boolean default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Row Level Security yoqiladi: RLS YoQANDA jadvalni himoyasiz qoladi,
-- shuning uchun avval yoqamiz, so'ng aniq ruxsatlar yozamiz.
alter table materials enable row level security;

-- 1) Hamma (tashrif buyuruvchi) faqat O'QIY oladi
create policy "hamma oqiy" on materials
  for select using (true);

-- 2) YOZISH faqat admin akkauntga (Supabase Auth ichida)
--    "role" = 'admin' bo'lsa. Buni 8-qadamda sozlaymiz.
create policy "faqat admin yozadi" on materials
  for all using (auth.jwt() -> 'app_metadata' ->> 'role' = 'admin')
  with check (auth.jwt() -> 'app_metadata' ->> 'role' = 'admin');
```

> Supabase'da yangi jadval uchun **RLS avtomatik yoqilmaydi** —
> shu sababli `enable row level security` qatorini o'tkazib yubormang.

**5-qadam — PDF'lar uchun xorja (Storage)**
1. Dashboard'da **Storage** → **New bucket**.
2. Nom: `materials`, uni **Private** qiling (ochiq emas).
3. Fayllar shu bucketda saqlanadi; ko'rsatish uchun **signed URL**
   (vaqtinchalik havola) yaratiladi.

**6-qadam — admin rolini berish**
1. Dashboard'da **Authentication → Users** → o'z akkauntingiz.
2. Uning `app_metadata` qismiga qo'shing: `"role": "admin"`
   (bu JWT ichida boradi va `service_role` kalitisiz ham ishlaydi).

**7-qadam — kodni Supabase'ga ulash (kelajakda)**
- Ochiq sayt uchun: `@supabase/supabase-js` o'rnatiladi, `createClient(url, anon_key)`
  — faqat `select` ruxsati bilan.
- Admin amallari (insert/update/delete) esa **server tomonida** qilinadi:
  yoki Supabase Edge Function, yoki `service_role` kaliti bor joyda.
  `service_role` hech qachon `admin.js` ichiga yozilmaydi.

**8-qadam — bepul tarif cheklovlari (taxminan)**
Supabase Free: ma'lumotlar bazasi ~500 MB, ombor ~1 GB, trafik ~5 GB/oy.
Birinchi versiya uchun bemalol yetadi. Cheklovlarni har doim
<https://supabase.com/pricing> sahifasidan tekshiring.

### 6.2. Hozir nima qilish kerak?

| Ish | Kim bajaradi? |
|---|---|
| Supabase'da akkaunt ochish | **Siz** (6.1, 1-2-qadam) |
| Region va database parolini tanlash | **Siz** |
| SQL jadvalini yaratish | **Siz** (yoki menga ayting — men yozib beraman) |
| `.env` da kuchli admin parol qo'yish | **Siz** |
| Kodni Supabase'ga ulash (7-qadam) | **Men** — siz akkaunt ochib, kalitlarni bergandan keyin |
| Saytni internetga joylash | Alohida so'rang (hali joylashtirilmagan) |

---

## 7. Hozirgi holat: nima tayyor, nima kerak

**Tayyor va ishlayapti:**
- Ochiq sayt: bosh sahifa, qidiruv, 5 ta fan bo'limi, material kartalari,
  batafsil sahifa, so'rov sahifasi, Aloqa/Biz haqimizda — o'zbek tilida.
- Mobil va noutbuk uchun mos dizayn.
- `/admin`: login (server tekshiruvi), material qo'shish/tahrirlash/o'chirish,
  PDF yuklash (10 MB gacha, xavfsiz saqlash).
- Bazа: `private/materials.json` (avtomatik yaratiladi, boshlang'ich
  10 ta namuna `data.js` dan ko'chiriladi).

**Hali qilinmagan (so'rayapsiz):**
1. **Internetga joylash (hosting)** — hali joylashtirilmagan, faqat mahalliy.
   Tayyorgarlik fayllari tayyor: [`deploy/DEPLOY.md`](deploy/DEPLOY.md) —
   hostingda akkaunt ochishdan HTTPS gacha bosqichma-bosqich qo'llanma.
2. **Supabase'ga o'tish** — 6-bo'limdagi reja; akkaunt siz ochasiz.
3. **Aloqa/so'rov formalari** — hozir brauzerda ko'rinadi, lekin emailga
   yuborilmaydi (buning uchun pochta xizmati kerak).
4. **To'lov** — ataylab qo'shilmadi (talab bo'yicha).

---

## 8. Tez-tez so'raladigan savollar

**S: Parolni unutdim?**
`.env` faylini ochib, `ADMIN_PASSWORD` qiymatini ko'ring yoki yangilang,
serverni qayta ishga tushiring.

**S: Materiallar qayerda saqlanadi?**
`private/materials.json` (matn) va `private/uploads/` (PDFlar).
Ikkalasi ham GitHub'ga tushmaydi va brauzerdan ochilmaydi.

**S: `data.js` ni o'zgartirishim kerakmi?**
Yo'q. Endi materiallar admin panel orqali qo'shiladi. `data.js` faqat
boshlang'ich namunalar va fanlar ro'yxati uchun.

**S: Server "port already in use" bersa?**
Boshqa portni yozing: `perl server.pl 8087`.

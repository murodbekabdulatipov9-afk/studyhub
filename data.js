/* ==========================================================================
   StudyHub — NAMUNA (MISOL) MAʼLUMOTLAR
   --------------------------------------------------------------------------
   BU FAYLDAGI BARCHA MATERIALLAR HAQIQIY EMAS.
   Ular sayt namoyishi uchun yaratilgan misollardir, tekshirilmagan
   va hech qanday universitet yoki manbaga aloqasi yoʻq.
   Yangi material qoʻshish endi ADMIN PANEL orqali amalga oshiriladi —
   bu fayl faqat boshlangʻich namunalar va fanlar roʻyxati uchun kerak.
   ========================================================================== */

/* Fanlar boʻlimlari — bosh sahifadagi karta shu roʻyxatdan chiziladi */
const STUDYHUB_CATEGORIES = [
  {
    id: "tibbiyot",
    name: "Tibbiyot",
    icon: "cross",
    short: "Anatomiya, fiziologiya va klinik fanlar",
    description: "Tibbiyot fakulteti talabalari uchun anatomiya, fiziologiya va klinik fanlar boʻyicha misol materiallar."
  },
  {
    id: "biologiya",
    name: "Biologiya",
    icon: "leaf",
    short: "Hujayra, genetika va tizimlar biologiyasi",
    description: "Hujayra biologiyasi, genetika va umumiy biologiya boʻyicha namuna konspekt va slaydlar."
  },
  {
    id: "kimyo",
    name: "Kimyo",
    icon: "flask",
    short: "Umumiy, anorganik va organik kimyo",
    description: "Umumiy, anorganik va organik kimyo mavzulari boʻyicha misol prezentatsiya va qoʻllanmalar."
  },
  {
    id: "psixologiya",
    name: "Psixologiya",
    icon: "chat",
    short: "Umumiy, ijtimoiy va tibbiy psixologiya",
    description: "Umumiy psixologiya boʻyicha konspekt, maʼruza slaydlari va mashq materiallari namunalari."
  },
  {
    id: "umumiy",
    name: "Umumiy fanlar",
    icon: "book",
    short: "Til, statistika va akademik yozish",
    description: "Tillar, statistika, akademik yozish va boshqa umumiy fanlar boʻyicha namuna qoʻllanmalar."
  }
];

/* Materiallar — server (admin panel orqali qoʻshilganlari bilan birga)
   shu roʻyxatdan boshlangʻich nusxani oladi, soʻng oʻz bazasida saqlaydi.
   Har bir yozuv: id, category, title, type, format, description, details, topics */
const STUDYHUB_MATERIALS = [
  {
    id: 1,
    category: "tibbiyot",
    title: "Yurak-qon tomir tizimi: asosiy tuzilishlar",
    type: "Prezentatsiya",
    format: "PPTX · 24 slayd",
    description: "Yurak bosqichlari va qon aylanish yoʻllarini sodda sxemalar bilan tushuntiruvchi namuna slaydlar toʻplami.",
    details: "Ushbu namuna prezentatsiya yurakning toʻrt bosqichini, qonning katta va kichik aylanish yoʻllarini oddiy sxemalar orqali koʻrsatadi. Har bir boʻlim oxirida 2–3 ta nazorat savoli qoʻyilgan. Matn taʼlim namoyishi uchun yozilgan va haqiqiy darslik sifatida talab qilinmaydi.",
    topics: [
      "Yurak bosqichlari va ularning tartibi",
      "Katta va kichik qon aylanish yoʻli",
      "Gipertoniya haqida sodda tushuntirish",
      "Nazorat savollari (10 ta)"
    ]
  },
  {
    id: 2,
    category: "tibbiyot",
    title: "Anatomiya konspekti: koʻkrak qafasi aʼzolari",
    type: "Konspekt",
    format: "PDF · 12 sahifa",
    description: "Nafas olish aʼzolari va koʻkrak qafasi suyaklari boʻyicha qisqa, izohli namuna konspekt.",
    details: "Material nafas olish tizimining asosiy aʼzolari, ularning joylashuvi va vazifasini bayon qiladi. Har bir mavzu oxirida asosiy atamalar roʻyxati va oʻz-oʻzini tekshirish savollari keltirilgan. Bu misol matn, tibbiy yoʻriqnoma emas.",
    topics: [
      "Oʻpkaning umumiy tuzilishi",
      "Bronxlar va alveolalar vazifasi",
      "Koʻkrak qafasi suyaklari",
      "Asosiy atamalar lugʻati"
    ]
  },
  {
    id: 3,
    category: "biologiya",
    title: "Hujayra boʻlinishi: mitoz va meioz",
    type: "Prezentatsiya",
    format: "PPTX · 18 slayd",
    description: "Mitoz va meioz bosqichlarini solishtiruvchi slaydlar, rasmlar va qisqa tushuntirishlar.",
    details: "Slaydlar hujayra boʻlinish bosqichlarini navbatma-navbat koʻrsatadi va ikkala jarayonni solishtirish jadvali bilan yakunlanadi. Oʻqituvchi uchun alohida blokda mashq topshiriqlari bor. Barcha matnlar namuna maʼlumotdir.",
    topics: [
      "Interfaza va boʻlinish bosqichlari",
      "Mitozning toʻrt bosqichi",
      "Meioz va uning biologik ahamiyati",
      "Solishtirish jadvali"
    ]
  },
  {
    id: 4,
    category: "biologiya",
    title: "Mendel qonunlari: amaliy mashqlar",
    type: "Mustaqil ish",
    format: "DOCX · 6 sahifa",
    description: "Bir va ikki belgili kesishmalar boʻyicha hisob masalalari hamda yashirin javob kaliti.",
    details: "Mustaqil ishda avval qisqa nazariy eslatma, soʻng 8 ta bosqichma-bosqich masola berilgan. Har bir masalaning boshlangʻich varianti va javob kaliti alohida blokda keltirilgan. Masalalar namuna maʼlumot sifatida tayyorlangan.",
    topics: [
      "Bir belgili kesishma masalalari",
      "Ikki belgili kesishma masalalari",
      "Punnett toʻrini toʻldirish",
      "Javob kaliti"
    ]
  },
  {
    id: 5,
    category: "kimyo",
    title: "Alkanganlar: tuzilishi va xossalari",
    type: "Prezentatsiya",
    format: "PPTX · 20 slayd",
    description: "Alkanganlar oilasi, izomeriya va oksidlanish reaksiyalariga oid namuna slaydlar.",
    details: "Prezentatsiya alkanganlar umumiy formulasi, nomlash qoidalari va ularning fizik-kimyoviy xossalarini oʻz ichiga oladi. Oxirgi slaydlarda test savollari va laboratoriya mashgʻuloti uchun tavsiyalar joylashgan. Material haqiqiy hisoblanmaydi.",
    topics: [
      "Nomlash qoidalari",
      "Izomeriya turlari",
      "Oksidlanish reaksiyalari",
      "Test savollari (12 ta)"
    ]
  },
  {
    id: 6,
    category: "kimyo",
    title: "Kimyoviy tenglamalarni tenglashtirish",
    type: "Qoʻllanma",
    format: "PDF · 9 sahifa",
    description: "Elektronlar muvozanati usuli bilan tenglama tuzish boʻyicha qisqa qoʻllanma va mashqlar.",
    details: "Qoʻllanma tenglashuvchanlikka oid asosiy tushunchalardan boshlab, reaksiyalarni tenglashtirish tartibini misollar bilan koʻrsatadi. Har bir qadam alohida raqamlangan. Oxirida 15 ta mustaqil mashq berilgan.",
    topics: [
      "Massa muvozanati qonuniyliklari",
      "Elektronlar muvozanati usuli",
      "Kislota-baza reaksiyalari",
      "15 ta mustaqil mashq"
    ]
  },
  {
    id: 7,
    category: "psixologiya",
    title: "Xotira turlari va uning xususiyatlari",
    type: "Konspekt",
    format: "PDF · 14 sahifa",
    description: "Qisqa, uzoq va ishchi xotira boʻyicha namuna konspekt, shuningdek oddiy mashqlar misollari.",
    details: "Konspekt xotiraning bosqichlarini — kodlash, saqlash va tiklash — sodda tilda tushuntiradi. Unda xotirani mustahkamlash uchun tavsiyalar ham bor. Bu namuna matn boʻlib, ilmiy manba sifatida keltirilmagan.",
    topics: [
      "Xotira bosqichlari",
      "Qisqa va uzoq muddatli xotira",
      "Ishchi xotira modeli",
      "Tavsiyalar roʻyxati"
    ]
  },
  {
    id: 8,
    category: "psixologiya",
    title: "Motivatsiya nazariyalari: kirish maʼruzasi",
    type: "Prezentatsiya",
    format: "PPTX · 16 slayd",
    description: "Motivatsiya tushunchasi va ikkita mashhur nazariyani solishtiruvchi kirish maʼruzasi slaydlari.",
    details: "Slaydlar motivatsiya tushunchasini, ichki va tashqi motivatsiyani ajratadi va nazariyalarni taqqoslash jadvali bilan yakunlanadi. Har bir slaydda bitta asosiy gʻoya yozilgan. Barcha kontent namuna maʼlumotlardir.",
    topics: [
      "Motivatsiya tushunchasi",
      "Gʻoya piramidasi sifatidagi ehtiyojlar zanjiri",
      "Ichki va tashqi motivatsiya",
      "Nazariyalarni taqqoslash jadvali"
    ]
  },
  {
    id: 9,
    category: "umumiy",
    title: "Akademik yozish: kurs ishi tuzilmasi",
    type: "Qoʻllanma",
    format: "PDF · 10 sahifa",
    description: "Kurs ishini yozish tartibi, sarlavhalar ierarxiyasi va materiallar sitatasi boʻyicha qoʻllanma.",
    details: "Qoʻllanma kurs ishining standart boʻlimlarini (kirish, adabiyotlar tahlili, usul, natijalar, xulosa) va har birining taxminiy hajmini koʻrsatadi. Shuningdek, manbadan iqtibos keltirish namunalari bor. Bu namunaviy oʻquv qoʻllanmadir.",
    topics: [
      "Kurs ishining boʻlimlari",
      "Sarlavha ierarxiyasi",
      "Iqtibos keltirish namunalari",
      "Plagiatni oldini olish"
    ]
  },
  {
    id: 10,
    category: "umumiy",
    title: "Statistika asoslari: dastur bilan misollar",
    type: "Konspekt",
    format: "PDF + jadval fayli · 11 sahifa",
    description: "Oʻrtacha, mediana, standart ogʻish va grafikalar boʻyicha amaliy namuna konspekt.",
    details: "Konspekt asosiy statistik koʻrsatkichlarni formulalar bilan tushuntiradi va ularni elektron jadvalda hisoblash tartibini koʻrsatadi. Ilova sifatida namuna fayl birga keladi. Maʼlumotlar sintetik, yaʼni namuna uchun maxsus yaratilgan.",
    topics: [
      "Markaziy tendensiya koʻrsatkichlari",
      "Tarqalish measlari",
      "Elektron jadval funksiyalari",
      "Grafikalar turlari"
    ]
  }
];

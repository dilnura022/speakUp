# SpeakUp — Vercel
1. Upload the contents of this folder to a new GitHub repository (package.json must be at the root).
2. Import the repository into Vercel, leave Root Directory at ./ and select Next.js.
3. Add MONGODB_URI in Environment Variables (MongoDB Atlas > Connect > Drivers). Allow Vercel network access in Atlas and use a dedicated database user.
4. Deploy. Check /api/health and register.

No Render or Brevo. Email ownership is not verified and password recovery is disabled. Optional ADMIN_EMAIL and ADMIN_PASSWORD (both, password >=8) enable administration; optional OPENAI_API_KEY enables AI. Do not commit secrets. Local: copy .env.example to .env.local, fill MongoDB URI, npm ci, npm run dev.

The existing single-document database design is retained; concurrent updates can return 503 and need retry. Not intended for large production workloads.


## Yangi modullar

### 1. Advanced Speech Analysis
- Nutq ravonligi, tuzilishi, so‘z xilma-xilligi va mazmuniy to‘liqlik ko‘rsatkichlari.
- AI roziligi berilsa, transcript `/api/speech/coach` orqali sozlangan AI provayderiga yuboriladi.
- AI kaliti yoki rozilik bo‘lmasa, taxminiy lokal tahlil ishlaydi. Lokal ko‘rsatkichlar grammatikani yoki dalillar sifatini to‘liq baholamaydi.

### 2. AI Virtual Audience
- Uchta tinglovchi nutq matniga mos savol va munosabat bildiradi.
- AI rejimi uchun `OPENAI_API_KEY` yoki `ANTHROPIC_API_KEY` kerak.
- AI ulanmagan bo‘lsa, demo reaksiyalari ko‘rsatiladi va interfeys buni alohida belgilaydi.

### 3. Advanced Analytics
- Oxirgi 10 mashqning o‘rtacha balli, nutq tezligi, mashq vaqti va ball dinamikasi.
- Yangi mashqlar bo‘yicha qo‘shimcha metrikalar foydalanuvchi sessiyasi bilan saqlanadi; eski sessiyalar ham ishlashda davom etadi.

## AI sozlash
1. `.env.example` faylidan nusxa olib, hosting muhitiga kerakli o‘zgaruvchilarni kiriting.
2. AI tahlili uchun `OPENAI_API_KEY` yoki `ANTHROPIC_API_KEY` kiriting.
3. Foydalanuvchi AI rozilik belgisini o‘zi yoqmaguncha transcript AI provayderiga yuborilmaydi.
4. AI ishlamasa, lokal tahlil va demo auditoriya ishlashda davom etadi.

## Tekshiruv
- Backend sintaksisi: `node --check backend/server.js`
- Feature testlari: `npm run test:features` (Node.js 22.6+ talab qilinadi)
- Frontend ishlab chiqish: `npm run dev`
- Production build: `npm run build`


Audio yozuvlar va hamjamiyat funksiyasi `docs/advanced-features.md` da tushuntirilgan. AI ovoz yetkazilishi bo‘yicha bahoni mikrofonning ovoz balandligi dinamikasi va pauzalaridan taxmin qiladi; hozircha xom audiodan aniq pitch yoki talaffuz xatolarini aniqlamaydi.

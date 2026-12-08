import ttsRouter from "./routes/tts.js";
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoClient } from 'mongodb';




// app.use(express.json());              // allaqachon bo'lsa, qayta qo'shmang
// app.use("/api", ttsRouter);    

const dir = path.dirname(fileURLToPath(import.meta.url));

// .env ni qo'lda o'qish (qo'shimcha paket kerak emas)
try {
  for (const l of fs.readFileSync(path.join(dir, '.env'), 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[2] && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const production = process.env.NODE_ENV === 'production';

const PORT = process.env.PORT || 4000;
const DATA_FILE = path.join(dir, 'db.json');
const FALLBACK_FILE = path.join(os.tmpdir(), 'speakup-db.json');

const PRICES = {
  month: { sum: 49000, days: 30 },
  year: { sum: 490000, days: 365 }
};

const FREE_DAILY = 3;
const AI_DAILY = 60;
const CODE_TTL = 10 * 60e3;
const RESEND_GAP = 60e3;
const MAX_TRIES = 5;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;

const defaultDb = () => {
  if (fs.existsSync(DATA_FILE)) {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  }
  return {
    secret: crypto.randomBytes(32).toString('hex'),
    users: {},
    pays: [],
    audios: []
  };
};

let db = defaultDb();
db.audios ||= [];
let stateCol = null;
let revision = 0;

async function initDb() {
  if (!process.env.MONGODB_URI) {
    if (production || process.env.VERCEL) throw new Error("Set MONGODB_URI");
    console.warn('Diqqat: MONGODB_URI topilmadi. Vaqtinchalik lokal fayl ishlatilmoqda:', FALLBACK_FILE);
    if (fs.existsSync(FALLBACK_FILE)) {
      db = JSON.parse(fs.readFileSync(FALLBACK_FILE, 'utf8'));
    }
    await save();
    return;
  }

  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  const database = client.db(process.env.MONGODB_DB || 'speakup');
  stateCol = database.collection('state');

  await stateCol.updateOne({_id:'speakup_main'}, {$setOnInsert:{...defaultDb(), revision:0}}, {upsert:true});
  await refresh();
  console.log('MongoDB ulandi.');
}

async function refresh() {
  if (!stateCol) return;
  const { _id, revision: rev, ...rest } = await stateCol.findOne({_id:'speakup_main'});
  revision = rev ?? 0;
  db = rest;
}
const save = async () => {
  const snapshot = structuredClone({secret:db.secret, users:db.users, pays:db.pays, audios:db.audios || []});
  if (!stateCol) { fs.writeFileSync(FALLBACK_FILE, JSON.stringify(snapshot)); return; }
  const filter = {_id:'speakup_main', ...(revision === 0 ? {$or:[{revision:0},{revision:{$exists:false}}]} : {revision})};
  const result = await stateCol.updateOne(filter, {$set:snapshot,$inc:{revision:1}});
  if (!result.matchedCount) throw Object.assign(new Error('Concurrent update; retry'),{status:503});
  revision++;
};

const today = () => new Date().toISOString().slice(0, 10);
const sign = (d) => crypto.createHmac('sha256', db.secret).update(d).digest('base64url');
const makeToken = (u) => {
  const p = Buffer.from(JSON.stringify({ e: u.email, x: Date.now() + 30 * 864e5 })).toString('base64url');
  return p + '.' + sign(p);
};
const userFromToken = (t) => {
  try {
    const [p, s] = String(t).split('.');
    const a = Buffer.from(sign(p || '')), b = Buffer.from(s || '');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const d = JSON.parse(Buffer.from(p, 'base64url').toString());
    const u = d.x > Date.now() ? db.users[d.e] || null : null;
    return u && isVerified(u) ? u : null;
  } catch { return null; }
};
const isVerified = (u) => u.verified !== false;
const codeHash = (email, code) => sign('vc:' + email + ':' + code);
const hits = new Map();
const limited = (req, max = 10, win = 3600e3) => {
  const k = req.path + ":" + req.ip, now = Date.now();
  const a = (hits.get(k) || []).filter((t) => now - t < win);
  a.push(now); hits.set(k, a);
  return a.length > max;
};
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
const me = (u) => {
  const premium = u.until > Date.now();
  return {
    email: u.email, premium,
    plan: premium ? u.plan : null, until: premium ? u.until : null,
    today: u.cnt.day === today() ? u.cnt.n : 0, limit: FREE_DAILY,
    ai: u.ai.day === today() ? u.ai.n : 0, aiLimit: AI_DAILY,
  };
};
const auth = (req, res, next) => {
  const u = userFromToken((req.headers.authorization || '').slice(7));
  if (!u) return res.status(401).json({ error: 'auth' });
  req.u = u; next();
};
const num = (v, max) => (Number.isFinite(+v) ? Math.max(0, Math.min(max, Math.round(+v))) : null);

const app = express();
app.disable('x-powered-by');
// Express 4 does not forward rejected async handlers automatically.
for (const method of ['get', 'post', 'delete']) {
  const original = app[method].bind(app);
  app[method] = (route, ...handlers) => handlers.length ? original(route, ...handlers.map(fn => (req,res,next) => Promise.resolve().then(() => fn(req,res,next)).catch(next))) : original(route);
}
app.get('/api/health', (req,res) => res.json({ok:true}));
app.use('/api/pay', express.json({ limit: '8mb' }));
app.use(express.json({ limit: '10mb' }));

app.use("/api", ttsRouter);

// Next.js rewrites orqali ishlaganda req.ip to'g'ri chiqishi uchun (TRUST_PROXY=1)
if (process.env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY) ? +process.env.TRUST_PROXY : process.env.TRUST_PROXY);

// Frontend boshqa domenda bo'lsa: CORS_ORIGIN=https://speakup.uz (vergul bilan bir nechta)
const ORIGINS = (process.env.CORS_ORIGIN || '').split(',').map((x) => x.trim()).filter(Boolean);
if (ORIGINS.length) {
  app.use((req, res, next) => {
    const o = req.headers.origin;
    if (o && (ORIGINS.includes('*') || ORIGINS.includes(o))) {
      res.setHeader('Access-Control-Allow-Origin', o);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
}


const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
if ((ADMIN_EMAIL || ADMIN_PASSWORD) && (!EMAIL.test(ADMIN_EMAIL) || ADMIN_PASSWORD.length < 8)) {
  console.error('ADMIN_EMAIL va ADMIN_PASSWORD (kamida 8 belgi) env da bo\'lishi shart');
  throw new Error("Invalid admin settings");
}
async function ensureAdmin() {
  if (!ADMIN_EMAIL) return;
  const existing = db.users[ADMIN_EMAIL];
  if (existing?.admin && existing.hash === hash(ADMIN_PASSWORD, existing.salt)) return;
  const salt = crypto.randomBytes(16).toString('hex');
  const base = db.users[ADMIN_EMAIL] || { email: ADMIN_EMAIL, cnt: { day: '', n: 0 }, ai: { day: '', n: 0 }, sessions: [], created: Date.now() };
  db.users[ADMIN_EMAIL] = { ...base, salt, hash: hash(ADMIN_PASSWORD, salt), verified: true, admin: true, plan: 'year', until: Math.max(base.until || 0, Date.now() + 3650 * 864e5) };
  await save();
}
app.get('/api/check', (req, res) => {
  const email = String(req.query.email || '').trim().toLowerCase();
  const u = Object.prototype.hasOwnProperty.call(db.users, email) ? db.users[email] : null;
  res.json({ exists: !!u && isVerified(u) });
});

app.post('/api/register', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const pw = String(req.body.password || '');
  const lang = req.body.lang === 'ru' ? 'ru' : 'uz';
  if (!EMAIL.test(email) || email.length > 120) return res.status(400).json({ error: 'email' });
  if (pw.length < 6 || pw.length > 100) return res.status(400).json({ error: 'short' });
  const old = Object.prototype.hasOwnProperty.call(db.users, email) ? db.users[email] : null;
  if (email === ADMIN_EMAIL || old) return res.status(409).json({ error: 'exists' });
  if (limited(req)) return res.status(429).json({ error: 'rate' });
  const salt = crypto.randomBytes(16).toString('hex');
  const u = (db.users[email] = {
    email, salt, hash: hash(pw, salt), plan: null, until: 0,
    cnt: { day: '', n: 0 }, ai: { day: '', n: 0 }, sessions: [], created: old?.created || Date.now(),
    verified: true,
  });
  await save();
  res.json({token:makeToken(u),user:{...me(u),admin:false}});
});





app.post('/api/login', async (req, res) => {
  if (limited(req, 20, 15*60e3)) return res.status(429).json({error:'rate'});
  const email = String(req.body.email || '').trim().toLowerCase();
  const u = Object.prototype.hasOwnProperty.call(db.users, email) ? db.users[email] : null;
  const pw = String(req.body.password || '');
  const ok = pw.length <= 100 && u && crypto.timingSafeEqual(Buffer.from(hash(pw, u.salt)), Buffer.from(u.hash));
  if (!ok) return res.status(401).json({ error: 'wrong' });
  if (!isVerified(u)) { u.verified = true; u.vcode = ''; u.resetPending = false; await save(); }
  res.json({ token: makeToken(u), user: {...me(u), admin: u.email === ADMIN_EMAIL} });
});




app.post('/api/admin/login', (req,res)=>{
 const email=String(req.body.email||'').trim().toLowerCase(), pw=String(req.body.password||'');
 if(limited(req, 10, 15*60e3)) return res.status(429).json({error:'rate'});
 if(!ADMIN_EMAIL || email!==ADMIN_EMAIL || pw!==ADMIN_PASSWORD) return res.status(401).json({error:'wrong'});
 const u=db.users[ADMIN_EMAIL]; res.json({token:makeToken(u), user:{...me(u),admin:true}});
});
const adminAuth=(req,res,next)=>{auth(req,res,()=>{if(req.u.email!==ADMIN_EMAIL)return res.status(403).json({error:'admin'});next();});};
app.get('/api/admin/payments',adminAuth,(req,res)=>res.json(db.pays.filter(x=>x.status==='pending').map(x=>({...x}))));
app.post('/api/admin/payments/:id',adminAuth,async(req,res)=>{const p=db.pays.find(x=>x.id===req.params.id && x.status==='pending'); if(!p)return res.status(404).json({error:'x'}); const u=db.users[p.email]; if(!u)return res.status(404).json({error:'user'}); if(req.body.approve===true){u.until=Math.max(Date.now(),u.until)+PRICES[p.plan].days*864e5;u.plan=p.plan;} p.status=req.body.approve===true?'approved':'rejected';delete p.receiptBase64;await save();res.json({ok:true});});
app.get('/api/admin/users',adminAuth,(req,res)=>res.json(Object.values(db.users).map(u=>({email:u.email,verified:isVerified(u),admin:!!u.admin,premium:u.until>Date.now(),plan:u.plan||null,until:u.until||0,created:u.created||0,ai:u.ai?.n||0,sessions:u.sessions?.length||0}))));
app.post('/api/admin/user/:email/premium',adminAuth,async(req,res)=>{const u=db.users[String(req.params.email).toLowerCase()];if(!u)return res.status(404).json({error:'user'});u.until=Date.now()+Math.max(1,Math.min(3650,Number(req.body.days)||30))*864e5;u.plan='admin';await save();res.json({ok:true});});
app.delete('/api/admin/user/:email',adminAuth,async(req,res)=>{const e=String(req.params.email).toLowerCase();if(e===ADMIN_EMAIL)return res.status(400).json({error:'admin'});delete db.users[e];await save();res.json({ok:true});});

app.get('/api/me', auth, (req, res) => res.json({...me(req.u),admin:req.u.email===ADMIN_EMAIL}));

app.get('/api/sessions', auth, (req, res) => res.json(req.u.sessions));
app.post('/api/sessions', auth, async (req, res) => {
  const u = req.u, premium = u.until > Date.now();
  if (u.cnt.day !== today()) u.cnt = { day: today(), n: 0 };
  if (!premium && u.cnt.n >= FREE_DAILY) return res.status(402).json({ error: 'limit' });
  const b = req.body || {};
  u.sessions.push({
    d: Date.now(), s: num(b.s, 100) ?? 0, w: num(b.w, 400), f: num(b.f, 999) ?? 0, p: num(b.p, 99),
    topic: typeof b.topic === 'string' ? b.topic.slice(0, 120) : undefined,
    words: num(b.words, 5000), dur: num(b.dur, 3600),
    clarity: num(b.clarity, 100), structure: num(b.structure, 100),
    vocabulary: num(b.vocabulary, 100), completeness: num(b.completeness, 100),
    grammar: num(b.grammar, 100), argumentation: num(b.argumentation, 100)
  });
  u.sessions = u.sessions.slice(-60);
  u.cnt.n++;
  await save();
  res.json({ me: me(u) });
});
app.delete('/api/sessions', auth, async (req, res) => { req.u.sessions = []; await save(); res.json({ ok: true }); });

app.get('/api/audios', auth, (req, res) => {
  const items = (db.audios || []).filter(a => a.visibility === 'public')
    .sort((a,b) => b.created - a.created).slice(0, 40)
    .map(a => ({ id:a.id, title:a.title, author:a.author, created:a.created,
      comments:(a.comments || []).slice(-30) }));
  res.json(items);
});
app.post('/api/audios', auth, async (req, res) => {
  if (limited(req, 8, 60 * 60e3)) return res.status(429).json({error:'rate'});
  const data = String(req.body?.audio || '');
  const match = data.match(/^data:(audio\/(?:webm|ogg|mp4|mpeg|wav));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return res.status(400).json({error:'audio'});
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > 2 * 1024 * 1024) return res.status(413).json({error:'size'});
  const visibility = req.body.visibility === 'public' ? 'public' : 'private';
  const item = {
    id: crypto.randomUUID(), owner:req.u.email, author:'SpeakUp o‘quvchisi',
    title:String(req.body.title || 'SpeakUp audio').slice(0,80),
    visibility, mime:match[1].toLowerCase(), audio:match[2],
    transcript:String(req.body.transcript || '').slice(0,2000),
    language:['uz','ru','en'].includes(req.body.language) ? req.body.language : 'uz',
    created:Date.now(), comments:[]
  };
  db.audios ||= [];
  // Keep the single MongoDB state document safely below MongoDB's 16 MB document limit.
  let storedBytes = db.audios.reduce((sum, a) => sum + Buffer.byteLength(a.audio || '', 'utf8'), 0);
  while (db.audios.length && storedBytes + Buffer.byteLength(item.audio, 'utf8') > 8 * 1024 * 1024) {
    const removed = db.audios.shift();
    storedBytes -= Buffer.byteLength(removed.audio || '', 'utf8');
  }
  db.audios.push(item);
  db.audios = db.audios.slice(-40);
  await save();
  res.json({ok:true,id:item.id,visibility});
});
app.get('/api/audios/:id', auth, (req,res) => {
  const item = (db.audios || []).find(a => a.id === req.params.id);
  if (!item || (item.visibility !== 'public' && item.owner !== req.u.email)) return res.status(404).json({error:'not_found'});
  const bytes = Buffer.from(item.audio, 'base64');
  res.setHeader('Content-Type', item.mime);
  res.setHeader('Content-Length', bytes.length);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(bytes);
});
app.post('/api/audios/:id/comments', auth, async (req,res) => {
  if (limited(req, 30, 60 * 60e3)) return res.status(429).json({error:'rate'});
  const item = (db.audios || []).find(a => a.id === req.params.id && a.visibility === 'public');
  if (!item) return res.status(404).json({error:'not_found'});
  const comment = String(req.body?.text || '').trim();
  if (!comment || comment.length > 500) return res.status(400).json({error:'comment'});
  item.comments ||= [];
  item.comments.push({author:'SpeakUp o‘quvchisi',text:comment,created:Date.now()});
  item.comments = item.comments.slice(-50);
  await save();
  res.json({ok:true});
});


app.post('/api/pay', auth, async (req, res) => {
  const plan = req.body.plan, p = PRICES[plan];
  if (!Object.hasOwn(PRICES, plan)) return res.status(400).json({ error: 'x' });
  const m = String(req.body.receipt || '').match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return res.status(400).json({ error: 'receipt' });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 2000 || buf.length > 1 * 1048576) return res.status(400).json({ error: 'receipt' });
  const u = req.u;
  if (db.pays.filter(x=>x.status==='pending').length >= 8) return res.status(429).json({error:'rate'});
  if (db.pays.some(x => x.email === u.email && x.status === "pending")) return res.status(409).json({error:"pending"});
  db.pays.push({
    email: u.email,
    plan,
    sum: p.sum,
    mime: `image/${m[1]}`,
    receiptBase64: m[2],
    status: "pending",
    id: crypto.randomUUID(),
    at: Date.now()
  });
  await save();
  res.json(me(u));
});

const LANG = { uz: "Uzbek (Latin script)", ru: 'Russian', en: 'English' };
const ROLES = [
  'You play a friendly classmate of the same age chatting about school life, hobbies and plans.',
  'You play a kind but attentive teacher who asks the student to explain a school topic or defend an idea, like an oral exam.',
  'You play a friendly interviewer running a mock interview for a school club, scholarship or first job.',
];


async function llm(system, messages) {
  const errors = [];

  // Providerlarni navbat bilan sinash
  const providers = [];

  if (process.env.GEMINI_API_KEY) {
    providers.push(async () => {
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'x-goog-api-key': process.env.GEMINI_API_KEY,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: system }]
            },
            contents: messages.map(m => ({
              role: m.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: m.content }]
            })),
            generationConfig: {
              maxOutputTokens: 700,
              temperature: 0.7
            }
          }),
          signal: AbortSignal.timeout(30000)
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error?.message || `Gemini HTTP ${response.status}`);
      }

      const result = data.candidates?.[0]?.content?.parts
        ?.map(p => p.text || '')
        .join('').trim();

      if (!result) throw new Error('Gemini returned empty response');

      return result;
    });
  }

  if (process.env.ANTHROPIC_API_KEY) {
    providers.push(async () => {
      const response = await fetch(
        'https://api.anthropic.com/v1/messages',
        {
          method: 'POST',
          headers: {
            'x-api-key': process.env.ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
            max_tokens: 700,
            system,
            messages
          }),
          signal: AbortSignal.timeout(30000)
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error?.message || `Anthropic HTTP ${response.status}`);
      }

      const result = data.content
        ?.filter(item => item.type === 'text')
        .map(item => item.text)
        .join('').trim();

      if (!result) throw new Error('Anthropic returned empty response');

      return result;
    });
  }

  if (process.env.OPENAI_API_KEY) {
    providers.push(async () => {
      const response = await fetch(
        'https://api.openai.com/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + process.env.OPENAI_API_KEY,
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
            max_tokens: 700,
            messages: [
              { role: 'system', content: system },
              ...messages
            ]
          }),
          signal: AbortSignal.timeout(30000)
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error?.message || `OpenAI HTTP ${response.status}`);
      }

      const result = data.choices?.[0]?.message?.content?.trim();

      if (!result) throw new Error('OpenAI returned empty response');

      return result;
    });
  }

  if (!providers.length) {
    throw new Error('nokey');
  }

  for (let i = 0; i < providers.length; i++) {
    try {
      const result = await providers[i]();
      return result;
    } catch (error) {
      const provider = ['Gemini', 'Anthropic', 'OpenAI']
        .filter((_, index) => {
          let count = 0;
          return providers.findIndex((_, j) => j === index) >= 0;
        })[i] || `Provider ${i + 1}`;

      console.error(`[AI] ${provider} failed:`, error.message);
      errors.push(`${provider}: ${error.message}`);
    }
  }

  throw new Error('All AI providers failed: ' + errors.join(' | '));
}



app.post('/api/speech/coach', auth, async (req, res) => {
  if (limited(req, 12, 60 * 60e3)) return res.status(429).json({ error: 'rate' });
  const u = req.u;
  if (u.ai.day !== today()) u.ai = { day: today(), n: 0 };
  if (u.ai.n >= AI_DAILY) return res.status(429).json({ error: 'aicap' });
  const text = String(req.body?.text || '').trim().slice(0, 4000);
  if (text.split(/\s+/).filter(Boolean).length < 5) return res.status(400).json({ error: 'short' });
  const lang = LANG[req.body?.lang] ? req.body.lang : 'uz';
  const vp = req.body?.voiceProfile || {};
  const voiceProfile = {
    averageVolume: Number.isFinite(Number(vp.averageVolume)) ? Math.max(0, Math.min(1, Number(vp.averageVolume))) : null,
    volumeVariation: Number.isFinite(Number(vp.volumeVariation)) ? Math.max(0, Math.min(1, Number(vp.volumeVariation))) : null,
    longPauseCount: Number.isFinite(Number(vp.longPauseCount)) ? Math.max(0, Math.min(100, Number(vp.longPauseCount))) : 0,
    durationSeconds: Number.isFinite(Number(vp.durationSeconds)) ? Math.max(0, Math.min(3600, Number(vp.durationSeconds))) : 0
  };
  const system = `You are SpeakUp's supportive public-speaking coach for students aged 13-17. Analyze the supplied speech transcript and the optional microphone dynamics summary. Reply in ${LANG[lang]}. Do not infer personality, diagnose anxiety, or judge the speaker. Return ONLY valid JSON with keys: clarity, structure, vocabulary, completeness, grammar, argumentation, intonation, voiceDelivery (all integer 0-100); strengths (array of 1-3 short strings); improvements (array of 1-3 short strings); summary (one short sentence); audience (exactly 3 objects with name, role, reaction, mood). Use audience roles peer, analyst, listener. mood must be engaged, thinking, or distracted. Evaluate intonation and voice delivery only cautiously from the provided volume variation and pause data; do not claim to hear pitch, pronunciation or sound quality because no raw audio is supplied. If no voice profile exists, set intonation and voiceDelivery to 0 and explain the limitation. Give specific, kind, age-appropriate feedback. Do not request personal information.`;
  try {
    const raw = await llm(system, [{ role: 'user', content: JSON.stringify({ transcript: text, voiceProfile }) }]);
    const clean = String(raw || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(clean);
    const score = (v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
    const feedback = {
      clarity: score(parsed.clarity), structure: score(parsed.structure),
      vocabulary: score(parsed.vocabulary), completeness: score(parsed.completeness),
      grammar: score(parsed.grammar), argumentation: score(parsed.argumentation),
      intonation: score(parsed.intonation), voiceDelivery: score(parsed.voiceDelivery),
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.slice(0, 3).map(x => String(x).slice(0, 180)) : [],
      improvements: Array.isArray(parsed.improvements) ? parsed.improvements.slice(0, 3).map(x => String(x).slice(0, 180)) : [],
      summary: String(parsed.summary || '').slice(0, 300), source: 'ai'
    };
    const allowedMood = ['engaged', 'thinking', 'distracted'];
    const audience = Array.isArray(parsed.audience) ? parsed.audience.slice(0, 3).map((x, i) => ({
      name: String(x.name || ['Maya', 'Aziz', 'Sam'][i]).slice(0, 24),
      role: ['audience.peer', 'audience.analyst', 'audience.listener'][i],
      reaction: String(x.reaction || '').slice(0, 220),
      mood: allowedMood.includes(x.mood) ? x.mood : 'thinking'
    })) : [];
    if (audience.length !== 3 || audience.some(x => !x.reaction)) throw new Error('invalid coach response');
    u.ai.n++;
    await save();
    res.json({ feedback, audience, me: me(u) });
  } catch (e) {
    console.error('speech coach:', e.message);
    res.status(502).json({ error: e.message === 'nokey' ? 'nokey' : 'coach' });
  }
});

app.post('/api/chat', auth, async (req, res) => {
  const u = req.u;
  if (!(u.until > Date.now())) return res.status(402).json({ error: 'premium' });
  if (u.ai.day !== today()) u.ai = { day: today(), n: 0 };
  if (u.ai.n >= AI_DAILY) return res.status(429).json({ error: 'aicap' });
  const lang = LANG[req.body.lang] ? req.body.lang : 'uz';
  const role = ROLES[req.body.role] || ROLES[0];
  const msgs = (Array.isArray(req.body.messages) ? req.body.messages : [])
    .slice(-12)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 600) }));
  if (!msgs.length || msgs[0].role !== 'user') msgs.unshift({ role: 'user', content: '(start the conversation)' });
  const system =
    `You are SpeakUp's speaking partner for school students aged 13-17 in Uzbekistan. ${role} ` +
    `Always reply in ${LANG[lang]}. Keep each reply to 1-3 short spoken sentences with simple words, no lists, no emojis, ` +
    `and end with a question that keeps the student talking. Stay on speaking practice and school-appropriate topics. ` +
    `Never ask for personal data such as address, phone number or school name. If asked about unsafe or adult topics, gently steer back. ` +
    `Every few turns give one short, kind tip about clarity or structure.`;
  try {
    const reply = await llm(system, msgs);
    if (!reply) throw new Error('empty');
    u.ai.n++; await save();
    res.json({ reply, me: me(u) });
   } catch (e) {
    console.error('chat error:', e.message);

    res.status(502).json({
      error: e.message === 'nokey' ? 'nokey' : 'llm',
      message: 'AI service is temporarily unavailable'
    });
  }
});




app.post('/api/chat/voice', auth, async (req, res) => {
  const u = req.u;

  if (!(u.until > Date.now())) {
    return res.status(402).json({ error: 'premium' });
  }

  const text = String(req.body.text || '').trim();
  const lang = ['uz', 'ru', 'en'].includes(req.body.lang)
    ? req.body.lang
    : 'uz';

  if (!text || text.length > 1000) {
    return res.status(400).json({ error: 'invalid_text' });
  }

const apiKey = process.env.AISHA_API_KEY;
if (!apiKey) return res.status(503).json({ error: 'voice_not_configured' });

try {
  const form = new FormData();
  form.append('transcript', text);
  form.append('language', lang);
  form.append('model', 'Gulnoza');
  form.append('mood', 'Neutral');
  form.append('speed', '1.0');

  const response = await fetch('https://back.aisha.group/api/v1/tts/post/', {
    method: 'POST',
    headers: { 'X-Api-Key': apiKey, 'Accept-Language': lang },
    body: form,
    signal: AbortSignal.timeout(30000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    console.error('Aisha TTS error:', response.status, JSON.stringify(data));
    return res.status(502).json({ error: 'voice_generation_failed' });
  }

  const audioUrl = data.audio_path || data.audio_url || data.url;
  if (!audioUrl) {
    console.error('Aisha: audio url yoq', JSON.stringify(data));
    return res.status(502).json({ error: 'voice_generation_failed' });
  }

  const audioRes = await fetch(audioUrl);
  const audioBuffer = Buffer.from(await audioRes.arrayBuffer());
  res.json({
    audio: audioBuffer.toString('base64'),
    contentType: audioRes.headers.get('content-type') || 'audio/wav'
  });
} catch (e) {
  console.error('Aisha TTS:', e.message);
  res.status(502).json({ error: 'voice_generation_failed' });
}
});




app.use((err, req, res, next) => { console.error(err.message); if (!res.headersSent) res.status(err.status || 500).json({error:"x"}); });
let ready;
let queue = Promise.resolve();
export default function handler(req,res) {
  const task = queue.catch(()=>{}).then(async()=>{
    try {
      if (!ready) ready = initDb().catch(e=>{ready=null;throw e;});
      await ready;
      await refresh();
      await ensureAdmin();
      await new Promise(resolve=>{res.once('finish',resolve);res.once('close',resolve);app(req,res);});
    } catch(e) { console.error(e.message); if (!res.headersSent) {res.statusCode=503;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({error:'x'}));} }
  });
  queue=task;
  return task;
}

'use client';
import { api, apiBlob } from '@/lib/api'
import { useEffect, useRef, useState } from 'react';
import { useApp } from '@/context/AppContext';
import { TG, analyze, fmt } from '@/lib/analyze';
import { buildLocalAudience, buildLocalFeedback } from '@/lib/advanced-analysis';
import VirtualAudience from '@/components/VirtualAudience';
import type { AudienceMember, Report } from '@/lib/types';
import LangSelect from '@/components/LangSelect';

interface Rec {
  on: boolean;
  fr: number[];
  t0: number;
  stream: MediaStream;
  ac: AudioContext;
  fin: string;
  fl?: number;
  sil: number;
  iv: number;
  sr: any;
  mediaRecorder: MediaRecorder | null;
  audioChunks: Blob[];
}

interface Status {
  key: string;
  err: boolean;
}



function AuthAudio({ id }: { id: string }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let objectUrl = '';
    apiBlob('/api/audios/' + id)
      .then((blob) => { if (!alive) return; objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [id]);
  if (failed) return <small>Audio yuklanmadi</small>;
  return <audio controls src={url || undefined} />;
}

function ReportView({ r }: { r: Report }) {
  const { t } = useApp();
  const score = r.score ?? 0;
  const vl = r.vol == null ? '–' : t(r.vol < 0.025 ? 'vq' : r.vol > 0.3 ? 'vl' : 'vo');
  const diff = r.prev == null ? null : score - r.prev;
  return (
    <>
      <div className="top">
        <div className="ring" style={{ ['--p' as string]: score }}>
          <b>{score}</b>
        </div>
        <div className="met">
          <div>{t('rep.pace')}<strong>{r.wpm == null ? '–' : r.wpm}</strong><em>{t('wpm')}</em></div>
          <div>{t('rep.fill')}<strong>{r.fill}</strong><em>{r.words} {t('words')}</em></div>
          <div>{t('rep.pause')}<strong>{r.lp == null ? '–' : r.lp}</strong><em>&gt; 2 s</em></div>
          <div>{t('rep.vol')}<strong>{vl}</strong><em>&nbsp;</em></div>
        </div>
      </div>
      {diff != null && (
        <p className="lab" style={{ margin: '12px 0 0' }}>
          {t('rep.prev')}{' '}
          <span className={diff >= 0 ? 'up' : 'dn'}>
            {diff >= 0 ? '+' : ''}
            {diff}
          </span>
        </p>
      )}
      <div className="tr">
        {r.parts.map((p, i) => (p.mark ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
      </div>
      <div className="advanced-report">
        <div className="feature-heading">
          <div><span className="eyebrow">ADVANCED SPEECH ANALYSIS</span><h3>{t('feedback.title')}</h3></div>
          <span className="source-pill">{r.analysisSource === 'ai' ? t('feedback.ai') : t('feedback.estimate')}</span>
        </div>
        {r.analysisSource === 'ai' && <p className="priv">{t('feedback.voiceNote')}</p>}
        <div className="feedback-metrics">
          {([
            ['feedback.clarity', r.clarity],
            ['feedback.structure', r.structure],
            ['feedback.vocabulary', r.vocabulary],
            ['feedback.completeness', r.completeness],
            ['feedback.grammar', r.grammar],
            ['feedback.argumentation', r.argumentation],
            ['feedback.intonation', r.intonation],
            ['feedback.voiceDelivery', r.voiceDelivery]
          ] as [string, number | undefined][]).map(([label, value]) => (
            <div className="feedback-metric" key={label}>
              <div><span>{t(label)}</span><b>{value == null ? '–' : value + '%'}</b></div>
              <div className="metric-track"><i style={{ width: Math.max(0, Math.min(100, value ?? 0)) + '%' }} /></div>
            </div>
          ))}
        </div>
        {r.summary && <p className="feedback-summary">{r.analysisSource === 'local' ? t(r.summary) : r.summary}</p>}
        <div className="feedback-columns">
          <div><h4>{t('feedback.strengths')}</h4><ul>{(r.strengths || []).map((x, i) => <li key={i}>{r.analysisSource === 'local' ? t(x) : x}</li>)}</ul></div>
          <div><h4>{t('feedback.improve')}</h4><ul>{(r.improvements || []).map((x, i) => <li key={i}>{r.analysisSource === 'local' ? t(x) : x}</li>)}</ul></div>
        </div>
      </div>
      <h3>{t('rep.tips')}</h3>
      <ul className="tips">
        {r.tips.map((k) => (
          <li key={k}>{t(k)}</li>
        ))}
      </ul>
    </>
  );
}

export default function TrainSection() {
  const { t, lang, ready, me, report, setReport, addSession } = useApp();

  const [ci, setCi] = useState(0);
  const [sl, setSl] = useState('uz-UZ');
  const [text, setText] = useState('');
  const [rec, setRec] = useState(false);
  const [status, setStatus] = useState<Status>({ key: 'idle', err: false });
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [room, setRoom] = useState<{ k: number; cells: string[] } | null>(null);
  const [audience, setAudience] = useState<AudienceMember[]>([]);
  const [audienceSource, setAudienceSource] = useState<'ai' | 'local'>('local');
  const [aiConsent, setAiConsent] = useState(false);
  const [recordedAudio, setRecordedAudio] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState('');
  const [audioVisibility, setAudioVisibility] = useState<'private' | 'public'>('private');
  const [audioMessage, setAudioMessage] = useState('');
  const [savingAudio, setSavingAudio] = useState(false);
  const [publicAudios, setPublicAudios] = useState<any[]>([]);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const cancelStartRef = useRef(false);

  useEffect(() => { setAiConsent(false); }, [me?.email]);

  const R = useRef<Rec | null>(null);
  const lastFr = useRef<number[] | null>(null);
  const textRef = useRef('');
  const ciRef = useRef(ci);
  ciRef.current = ci;
  const slRef = useRef(sl);
  slRef.current = sl;
  const lvlRef = useRef<number[]>([]);

  useEffect(() => {
    if (ready) setSl(lang === 'ru' ? 'ru-RU' : 'uz-UZ');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // Til yoki mavzu o'zgarganda holat xabari boshlang'ich ko'rinishga qaytadi (xato bo'lmasa)
  useEffect(() => {
    setStatus((s) => (R.current || s.err ? s : { key: report ? '' : 'idle', err: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, ci]);

  // Komponent yopilganda mikrofonni o'chirish
  useEffect(
    () => () => {
      const r = R.current;
      if (!r) return;
      r.on = false;
      clearInterval(r.iv);
      try { r.sr && r.sr.abort(); } catch {}
      try { if (r.mediaRecorder && r.mediaRecorder.state !== 'inactive') r.mediaRecorder.stop(); } catch {}
      try { if (r.mediaRecorder && r.mediaRecorder.state !== 'inactive') r.mediaRecorder.stop(); } catch {}
      r.stream.getTracks().forEach((x) => x.stop());
      try { r.ac.close(); } catch {}
      R.current = null;
    },
    []
  );

  useEffect(() => {
    if (!me) return;
    api<any[]>('/api/audios').then(setPublicAudios).catch(() => {});
  }, [me?.email]);

  useEffect(() => () => { if (audioUrl) URL.revokeObjectURL(audioUrl); }, [audioUrl]);

  useEffect(() => {
    if (!me) return;
    api<any[]>('/api/audios').then(setPublicAudios).catch(() => {});
  }, [me?.email]);

  useEffect(() => () => { if (audioUrl) URL.revokeObjectURL(audioUrl); }, [audioUrl]);

  const msg = (key: string, err = false) => setStatus({ key, err });
  const putText = (v: string) => {
    textRef.current = v;
    setText(v);
  };

  const finish = async () => {
    const txt = textRef.current.trim();
    const language = slRef.current.slice(0, 2);
    const r = analyze(txt, lastFr.current, TG[ciRef.current], language);
    if (r.words < 5 || r.score == null) {
      msg('empty', true);
      return;
    }
    const localFeedback = buildLocalFeedback(txt, language, r.wpm, r.fill);
    Object.assign(r, localFeedback, { analysisSource: 'local' as const });
    const localAudience = buildLocalAudience(txt, language);
    setAudience(localAudience);
    setAudienceSource('local');
    msg('rep.aiLoading');

    if (me && aiConsent) {
      try {
        const samples = lastFr.current || [];
        const mean = samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0;
        const variance = samples.length ? samples.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / samples.length : 0;
        const voiceProfile = {
          averageVolume: Number(mean.toFixed(4)),
          volumeVariation: Number(Math.sqrt(variance).toFixed(4)),
          longPauseCount: r.lp || 0,
          durationSeconds: r.dur || 0
        };
        const coached = await api<{ feedback: Partial<Report> & { source?: 'ai' }; audience: AudienceMember[] }>('/api/speech/coach', {
          method: 'POST', body: { text: txt, lang: language, voiceProfile }
        });
        if (coached.feedback && Array.isArray(coached.audience) && coached.audience.length === 3) {
          Object.assign(r, coached.feedback, { analysisSource: 'ai' as const });
          setAudience(coached.audience);
          setAudienceSource('ai');
        }
      } catch {
        // AI is optional: deterministic feedback remains available without a provider key.
      }
    }

    msg('');
    r.prev = addSession({
      d: Date.now(), s: r.score, w: r.wpm, f: r.fill, p: r.lp,
      topic: t('c' + ciRef.current), words: r.words, dur: r.dur,
      clarity: r.clarity, structure: r.structure, vocabulary: r.vocabulary, completeness: r.completeness,
      grammar: r.grammar, argumentation: r.argumentation
    });
    setReport(r);
    setTimeout(() => document.getElementById('rep')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
  };

  const start = () => {
    if (me && !me.premium && me.today >= me.limit) {
      msg('cap', true);
      document.getElementById('price')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      msg('deny', true);
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        if (cancelStartRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          cancelStartRef.current = false;
          return;
        }
        const w = window as any;
        const AC = w.AudioContext || w.webkitAudioContext;
        const ac: AudioContext = new AC();
        const an = ac.createAnalyser();
        an.fftSize = 1024;
        ac.createMediaStreamSource(stream).connect(an);
        const buf = new Float32Array(an.fftSize);

        let mediaRecorder: MediaRecorder | null = null;
        const audioChunks: Blob[] = [];
        try {
          if (typeof MediaRecorder !== 'undefined') {
            const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
            mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
            mediaRecorder.ondataavailable = (event) => { if (event.data && event.data.size) audioChunks.push(event.data); };
            mediaRecorder.start(250);
          }
        } catch { mediaRecorder = null; }
        const r: Rec = { on: true, fr: [], t0: Date.now(), stream, ac, fin: '', sil: 0, iv: 0, sr: null, mediaRecorder, audioChunks };
        R.current = r;
        lvlRef.current = [];
        setLevels([]);
        setElapsed(0);
        putText('');
        setReport(null);
        setRec(true);
        msg('live');

        r.iv = window.setInterval(() => {
          an.getFloatTimeDomainData(buf);
          let s = 0;
          for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
          const rms = Math.sqrt(s / buf.length);
          r.fr.push(rms);

          lvlRef.current = [...lvlRef.current, rms].slice(-24);
          setLevels(lvlRef.current);

          r.fl = Math.min(r.fl || 1, rms);
          const sp = rms > Math.max(0.015, r.fl * 3);
          r.sil = sp ? 0 : (r.sil || 0) + 0.1;
          let k = 0;
          const cells: string[] = [];
          for (let i = 0; i < 8; i++) {
            const on = r.sil < 1.5 + i * 0.6;
            if (on) k++;
            cells.push(on ? 'a' : 'off');
          }
          setRoom({ k, cells });

          setElapsed((Date.now() - r.t0) / 1000);
        }, 100);

        const SRc = w.SpeechRecognition || w.webkitSpeechRecognition;
        if (SRc) {
          const sr = new SRc();
          sr.continuous = true;
          sr.interimResults = true;
          sr.lang = slRef.current;
          r.sr = sr;
          sr.onresult = (ev: any) => {
            let it = '';
            for (let i = ev.resultIndex; i < ev.results.length; i++) {
              const x = ev.results[i][0].transcript;
              if (ev.results[i].isFinal) r.fin += x + ' ';
              else it += x;
            }
            putText(r.fin + it);
          };
          sr.onerror = (ev: any) => {
            if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') msg('nosr', true);
          };
          sr.onend = () => {
            if (R.current && R.current.on) {
              try { sr.start(); } catch {}
            }
          };
          try { sr.start(); } catch {}
        } else msg('nosr', true);
      })
      .catch(() => msg('deny', true));
  };

  const stop = (cancel = false) => {
    const r = R.current;
    if (!r) {
      if (cancel) { cancelStartRef.current = true; putText(''); setElapsed(0); setReport(null); setStatus({ key: 'idle', err: false }); }
      return;
    }
    r.on = false;
    clearInterval(r.iv);
    try { r.sr && (cancel ? r.sr.abort() : r.sr.stop()); } catch {}
    r.stream.getTracks().forEach((x) => x.stop());
    try { r.ac.close(); } catch {}
    lastFr.current = cancel ? null : r.fr;
    const recorder = r.mediaRecorder;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = () => {
        if (!cancel) {
          const blob = new Blob(r.audioChunks, { type: (recorder.mimeType || 'audio/webm').split(';')[0] });
          if (blob.size) { setRecordedAudio(blob); setAudioUrl(URL.createObjectURL(blob)); }
        }
      };
      try { recorder.stop(); } catch {}
    }
    R.current = null;
    setRec(false);
    setRoom(null);
    if (cancel) {
      putText(''); setRecordedAudio(null); setAudioUrl(''); setElapsed(0); setReport(null); setAudience([]);
      setAudioMessage(t('audio.cancelled')); setStatus({ key: 'idle', err: false });
    } else setTimeout(finish, 500);
  };

  const saveAudio = async () => {
    if (!recordedAudio) return;
    if (!me) { setAudioMessage(t('audio.login')); return; }
    if (recordedAudio.size > 2 * 1024 * 1024) { setAudioMessage(t('audio.tooLarge')); return; }
    setSavingAudio(true); setAudioMessage('');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(recordedAudio);
      });
      await api('/api/audios', { method: 'POST', body: {
        title: t('c' + ci), visibility: audioVisibility, audio: dataUrl,
        transcript: textRef.current.slice(0, 2000), language: slRef.current.slice(0, 2)
      }});
      setAudioMessage(t('audio.saved'));
      if (audioVisibility === 'public') api<any[]>('/api/audios').then(setPublicAudios).catch(() => {});
    } catch { setAudioMessage(t('audio.saveError')); }
    finally { setSavingAudio(false); }
  };

  const postAudioComment = async (audioId: string) => {
    const comment = (commentDrafts[audioId] || '').trim();
    if (!comment) return;
    try {
      await api('/api/audios/' + audioId + '/comments', { method: 'POST', body: { text: comment } });
      setCommentDrafts((old) => ({ ...old, [audioId]: '' }));
      setPublicAudios((old) => old.map((a) => a.id === audioId ? { ...a, comments: [...(a.comments || []), { author: me?.email || '', text: comment }] } : a));
    } catch { setAudioMessage(t('audio.commentError')); }
  };

  const pad = Array.from({ length: 24 }, (_, i) => levels[i - (24 - levels.length)] || 0);
  const lim = me && !me.premium ? t('lim') + ' ' + me.today + ' / ' + me.limit : '';

  return (
    <section id="train" style={{ paddingTop: 20 }}>
      <div className="wrap">
        <div className="card">
          <h2>{t('tr.h')}</h2>
          <div className="lab">{t('tr.pick')}</div>
          <div className="row" id="chips" style={{ marginTop: 8 }}>
            {[0, 1, 2, 3].map((i) => (
              <button
                key={i}
                type="button"
                className="chip"
                aria-pressed={i === ci}
                onClick={() => {
                  if (R.current) return;
                  setCi(i);
                }}
              >
                {t('c' + i)}
              </button>
            ))}
          </div>
          <div className="prompt" id="pr">{t('p' + ci)}</div>
          <div className="row">
            <label className="lab" htmlFor="sl">{t('tr.lang')}</label>
          <LangSelect id="sl" value={sl} onChange={setSl} />
          </div>
          <div className="stagebox">
            <button
              id="rb"
              type="button"
              className={rec ? 'on' : ''}
              aria-label={t(rec ? 'stop' : 'start')}
              onClick={() => (R.current ? stop() : start())}
            />
            <div>
              <div className="tm">
                <span id="tm">{fmt(elapsed)}</span> <small id="tg">/ {fmt(TG[ci])} {t('goal')}</small>
              </div>
              <div className="pg">
                <div id="pgb" style={{ width: Math.min(100, (elapsed / TG[ci]) * 100) + '%' }} />
              </div>
            </div>
            <div className="lv" id="lv" aria-hidden="true">
              {pad.map((x, i) => (
                <span key={i} style={{ height: Math.max(4, Math.min(46, x * 320)) + 'px' }} />
              ))}
            </div>
          </div>
          <div className="lab">{t('cl.h')}</div>
          <div className="cls" id="cls" aria-hidden="true">
            {Array.from({ length: 8 }, (_, i) => (
              <i key={i} className={room ? room.cells[i] : ''} />
            ))}
          </div>
          <div className="priv" id="cln">{room ? t('cl.n') + ' ' + room.k + ' / 8' : t('cl.idle')}</div>
          <div className="priv" id="lim">{lim}</div>
          <div id="st" className={status.err ? 'err' : ''} role="status" aria-live="polite">
            {status.key ? t(status.key) : ''}
          </div>
          <label className="lab" htmlFor="tx">{t('tr.text')}</label>
          <textarea id="tx" spellCheck={false} value={text} onChange={(e) => putText(e.target.value)} />
          {me && <label className="ai-consent"><input type="checkbox" checked={aiConsent} onChange={(e) => setAiConsent(e.target.checked)} /> <span>{t('feedback.aiConsent')}</span></label>}
          <div className="row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
            <button className="btn ghost" id="re" type="button" onClick={finish} disabled={rec}>{t('tr.an')}</button>
            {rec && <button className="btn ghost" type="button" onClick={() => stop(true)}>{t('audio.reset')}</button>}
          </div>
          {recordedAudio && !rec && <div className="audio-review">
            <h3>{t('audio.yourRecording')}</h3><audio controls src={audioUrl} />
            {me && <div className="row" style={{ flexWrap: 'wrap', marginTop: 10 }}>
              <label className="lab" htmlFor="audio-visibility">{t('audio.visibility')}</label>
              <select id="audio-visibility" value={audioVisibility} onChange={(e) => setAudioVisibility(e.target.value as 'private' | 'public')}>
                <option value="private">{t('audio.private')}</option><option value="public">{t('audio.public')}</option>
              </select>
              <button className="btn" type="button" onClick={saveAudio} disabled={savingAudio}>{savingAudio ? t('audio.saving') : t('audio.publishSave')}</button>
            </div>}
            <p className="priv">{t('audio.privacyNote')}</p>
          </div>}
          {audioMessage && <p className="priv" role="status">{audioMessage}</p>}
          {me && <section className="public-audio-wall">
            <h3>{t('audio.community')}</h3>
            {publicAudios.map((item) => <article className="audio-community-item" key={item.id}>
              <b>{item.title}</b><small>{item.author}</small><AuthAudio id={item.id} />
              <div className="audio-comment-list">{(item.comments || []).map((c: any, i: number) => <p key={i}><b>{c.author}:</b> {c.text}</p>)}</div>
              <div className="row"><input aria-label={t('audio.writeComment')} value={commentDrafts[item.id] || ''} onChange={(e) => setCommentDrafts((old) => ({ ...old, [item.id]: e.target.value }))} placeholder={t('audio.writeComment')} />
                <button className="btn ghost" type="button" onClick={() => postAudioComment(item.id)}>{t('audio.comment')}</button>
              </div>
            </article>)}
          </section>}
          <div id="rep" hidden={!report}>
            {report && <ReportView r={report} />}
          </div>
          {report && audience.length > 0 && <VirtualAudience members={audience} source={audienceSource} />}
        </div>
      </div>
    </section>
  );
}

"use client";
import { useState } from 'react';
import { useApp } from '../context/AppContext';
import { api, setToken } from '../lib/api';
import type { ApiError, Me } from '../lib/types';
export default function AuthSection(){
 const {t,lang,mode,setMode,enter}=useApp();
 const [email,setEmail]=useState(''),[pw,setPw]=useState(''),[err,setErr]=useState(''),[busy,setBusy]=useState(false);
 const L=mode==='login';
 async function go(){if(busy)return;setErr('');setBusy(true);try{const j=await api<{token:string;user:Me}>(L?'/api/login':'/api/register',{method:'POST',body:{email,password:pw,lang}});setToken(j.token);setPw('');enter(j.user,!j.user.admin);}catch(e){setErr('er.'+((e as ApiError)?.error||'x'));}finally{setBusy(false);}}
 return <section id="auth" style={{paddingTop:20}}><div className="wrap"><div className="card" style={{maxWidth:480}}><div className="row" role="tablist"><button className="chip" aria-pressed={L} onClick={()=>{setMode('login');setErr('')}}>{t('au.login')}</button><button className="chip" aria-pressed={!L} onClick={()=>{setMode('reg');setErr('')}}>{t('au.reg')}</button></div><h2 style={{marginTop:14}}>{t(L?'au.lh':'au.rh')}</h2><p className="lead">{t(L?'au.lsub':'au.sub')}</p><form onSubmit={e=>{e.preventDefault();void go()}}><label className="lab" htmlFor="em">{t('au.em')}</label><input id="em" type="email" required maxLength={120} autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}/><label className="lab" htmlFor="pw">{t('au.pw')}</label><input id="pw" type="password" required minLength={6} maxLength={100} autoComplete={L?'current-password':'new-password'} value={pw} onChange={e=>setPw(e.target.value)}/><div className="priv" role="alert" style={{color:'var(--bad)'}}>{err?t(err):''}</div><button className="btn" disabled={busy} style={{marginTop:14}}>{busy?'…':t(L?'au.login':'au.reg')}</button></form></div></div></section>;
}

'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApp } from '@/context/AppContext';
type User = { email: string; verified: boolean; admin: boolean; premium: boolean; plan: string | null; until: number; created: number; ai: number; sessions: number };
export default function AdminDashboard() {
    const { me, leave, lang } = useApp(); const [users, setUsers] = useState<User[]>([]); const [err, setErr] = useState('');
    const [payments, setPayments] = useState<{ id: string; email: string; sum: number; mime: string; receiptBase64: string }[]>([]);
    const loadPayments = () => api<typeof payments>('/api/admin/payments').then(setPayments).catch(() => setErr('Payments API error'));
    const load = () => api<User[]>('/api/admin/users').then(setUsers).catch(() => setErr('Admin API error'));
    useEffect(() => { load(); loadPayments() }, []);
    const date = (n: number) => n ? new Date(n).toLocaleDateString() : '—';
    return <section className="wrap" style={{ padding: '30px 0' }}><div className="card">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}><h2>Admin Dashboard</h2><button className="btn ghost" onClick={leave}>{lang === 'ru' ? 'Выйти' : 'Chiqish'}</button></div>
        <p>{lang === 'ru' ? 'Пользователи' : 'Foydalanuvchilar'}: {users.length}</p>{err && <p>{err}</p>}
        <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 700 }}><thead><tr>{['Email', 'Verified', 'Premium', 'Created', 'AI', 'Sessions', 'Actions'].map(x => <th key={x} style={{ textAlign: 'left', padding: 8 }}>{x}</th>)}</tr></thead><tbody>
            {users.map(u => <tr key={u.email} style={{ borderTop: '1px solid var(--line, #ddd)' }}><td style={{ padding: 8 }}>{u.email}{u.admin ? ' (admin)' : ''}</td><td>{u.verified ? '✓' : '—'}</td><td>{u.premium ? '✓' : '—'}</td><td>{date(u.created)}</td><td>{u.ai}</td><td>{u.sessions}</td><td style={{ padding: 8, display: 'flex', gap: 6 }}><button className="btn ghost" onClick={() => api(`/api/admin/user/${encodeURIComponent(u.email)}/premium`, { method: 'POST', body: { days: 30 } }).then(load)} disabled={u.admin}>{lang === 'ru' ? '+ Premium' : 'Premium +30'}</button><button className="btn ghost" onClick={() => { if (confirm('Delete ' + u.email + '?')) api(`/api/admin/user/${encodeURIComponent(u.email)}`, { method: 'DELETE' }).then(load) }} disabled={u.admin}>{lang === 'ru' ? 'Удалить' : 'O‘chirish'}</button></td></tr>)}
        </tbody></table></div><h3>{lang === 'ru' ? 'Чеки на проверке' : 'Tekshiriladigan cheklar'}</h3>{payments.map(p => <div key={p.id}><p>{p.email} — {p.sum} UZS</p><img style={{ maxWidth: 240 }} src={`data:${p.mime};base64,${p.receiptBase64}`} alt="Receipt" /><div>{[true, false].map(approve => <button key={String(approve)} className="btn ghost" onClick={() => { if (confirm(approve ? 'Confirm actual bank payment?' : 'Reject receipt?')) api(`/api/admin/payments/${p.id}`, { method: 'POST', body: { approve } }).then(() => { load(); loadPayments() }).catch(() => setErr('Payment API error')) }}>{approve ? 'Approve' : 'Reject'}</button>)}</div></div>)}</div></section>
}

import { useEffect, useState } from 'react';
import { api, User } from './api';

type PlatformUser = Omit<User, 'can_create_properties'>;

export default function AdminPanel({ userId, onError }: { userId: number; onError: (message: string) => void }) {
  const [users, setUsers] = useState<PlatformUser[] | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const refresh = async () => {
    try {
      setUsers((await api<{ users: PlatformUser[] }>('/admin/users')).users);
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Nutzerverwaltung konnte nicht geladen werden.');
    }
  };
  useEffect(() => { void refresh(); }, []);
  const update = (id: number, patch: Partial<PlatformUser>) => {
    setUsers((current) => current?.map((user) => user.id === id ? { ...user, ...patch } : user) ?? null);
  };
  const save = async (user: PlatformUser) => {
    setSaving(user.id);
    try {
      await api(`/admin/users/${user.id}`, 'PUT', { role: user.role, account_status: user.account_status });
      await refresh();
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Nutzer konnte nicht gespeichert werden.');
      await refresh();
    } finally { setSaving(null); }
  };
  return <section className="panel admin-section">
    <div className="panel-heading"><div><span className="eyebrow">PLATTFORMVERWALTUNG</span><h2>Benutzer &amp; Admins</h2></div><button className="button button-light" onClick={() => void refresh()}>Aktualisieren</button></div>
    <p className="muted">Administrator ist eine zusätzliche Plattformrolle. Eigentümer-, Bearbeiter- und Betrachter-Rechte werden je Mandant vergeben. Das eigene Plattformkonto kann hier nicht geändert werden.</p>
    {!users ? <p>Lädt …</p> : <div className="table-scroll"><table><thead><tr><th>Benutzer</th><th>Status</th><th>Plattformrolle</th><th /></tr></thead><tbody>{users.map((user) => <tr key={user.id}>
      <td><strong>{user.name}</strong><br /><small>{user.email}</small></td>
      <td><select disabled={user.id === userId || saving !== null} aria-label={`Kontostatus ${user.name}`} value={user.account_status} onChange={(event) => update(user.id, { account_status: event.target.value as User['account_status'] })}><option value="active">Aktiv</option><option value="pending">Wartet auf Freigabe</option><option value="disabled">Deaktiviert</option></select></td>
      <td><select disabled={user.id === userId || saving !== null} aria-label={`Plattformrolle ${user.name}`} value={user.role} onChange={(event) => update(user.id, { role: event.target.value as User['role'] })}><option value="user">Kein Admin</option><option value="admin">Admin</option></select></td>
      <td>{user.id !== userId && <button className="button button-dark" disabled={saving !== null} onClick={() => void save(user)}>Speichern</button>}</td>
    </tr>)}</tbody></table></div>}
  </section>;
}

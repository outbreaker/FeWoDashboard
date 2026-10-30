import { useEffect, useState } from 'react';
import { api } from './api';

interface AdminUser {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'user';
  account_status: 'pending' | 'active' | 'disabled';
  can_create_properties: boolean;
}

interface AdminProperty {
  id: number;
  name: string;
  user_id: number;
}

interface PropertyGrant {
  user_id: number;
  property_id: number;
  can_view: boolean;
  can_edit: boolean;
}

interface AdminData {
  users: AdminUser[];
  properties: AdminProperty[];
  access: PropertyGrant[];
}

export default function AdminPanel({ onError }: { onError: (message: string) => void }) {
  const [data, setData] = useState<AdminData | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const refresh = async () => {
    try {
      setData(await api<AdminData>('/admin/users'));
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Nutzerverwaltung konnte nicht geladen werden.');
    }
  };

  useEffect(() => { void refresh(); }, []);

  const updateUser = (id: number, patch: Partial<AdminUser>) => {
    setData((current) => current && ({
      ...current,
      users: current.users.map((user) => user.id === id ? { ...user, ...patch } : user),
    }));
  };

  const updateGrant = (userId: number, propertyId: number, patch: Partial<PropertyGrant>) => {
    setData((current) => {
      if (!current) return current;
      const currentGrant = current.access.find((grant) => grant.user_id === userId && grant.property_id === propertyId)
        ?? { user_id: userId, property_id: propertyId, can_view: false, can_edit: false };
      const next = { ...currentGrant, ...patch };
      if (patch.can_edit === true) next.can_view = true;
      if (patch.can_view === false) next.can_edit = false;
      const access = current.access.filter((grant) => !(grant.user_id === userId && grant.property_id === propertyId));
      if (next.can_view || next.can_edit) access.push(next);
      return { ...current, access };
    });
  };

  const saveUser = async (user: AdminUser) => {
    setSaving(`user-${user.id}`);
    try {
      await api(`/admin/users/${user.id}`, 'PUT', {
        account_status: user.account_status,
        can_create_properties: user.can_create_properties,
      });
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Nutzer konnte nicht gespeichert werden.');
    } finally {
      setSaving(null);
    }
  };

  const saveGrant = async (grant: PropertyGrant) => {
    const key = `grant-${grant.user_id}-${grant.property_id}`;
    setSaving(key);
    try {
      await api('/admin/property-access', 'PUT', grant);
    } catch (issue) {
      onError(issue instanceof Error ? issue.message : 'Berechtigung konnte nicht gespeichert werden.');
      await refresh();
    } finally {
      setSaving(null);
    }
  };

  if (!data) return <section className="panel admin-panel"><p>Nutzerverwaltung wird geladen …</p></section>;
  const regularUsers = data.users.filter((user) => user.role !== 'admin');

  return (
    <div className="admin-panel">
      <section className="panel admin-section">
        <div className="panel-heading"><div><span className="eyebrow">KONTEN UND FREIGABEN</span><h2>Benutzer</h2></div><button className="button button-light" onClick={() => void refresh()}>Aktualisieren</button></div>
        {regularUsers.length === 0 ? <p className="muted">Es gibt noch keine registrierten Benutzer.</p> : (
          <div className="table-scroll"><table><thead><tr><th>Benutzer</th><th>Status</th><th>Ferienwohnungen anlegen</th><th /></tr></thead><tbody>
            {regularUsers.map((user) => <tr key={user.id}>
              <td><span className="admin-user-copy"><strong>{user.name}</strong><small>{user.email}</small></span></td>
              <td><select aria-label={`Kontostatus ${user.name}`} value={user.account_status} onChange={(event) => updateUser(user.id, { account_status: event.target.value as AdminUser['account_status'] })}><option value="pending">Wartet auf Freigabe</option><option value="active">Aktiv</option><option value="disabled">Deaktiviert</option></select></td>
              <td><input aria-label={`Ferienwohnungen anlegen für ${user.name}`} type="checkbox" checked={user.can_create_properties} onChange={(event) => updateUser(user.id, { can_create_properties: event.target.checked })} /></td>
              <td><button className="button button-dark" disabled={saving === `user-${user.id}`} onClick={() => void saveUser(user)}>{saving === `user-${user.id}` ? 'Speichert …' : 'Speichern'}</button></td>
            </tr>)}
          </tbody></table></div>
        )}
      </section>

      <section className="panel admin-section">
        <div className="panel-heading"><div><span className="eyebrow">OBJEKTZUGRIFF</span><h2>Berechtigungen je Ferienwohnung</h2></div></div>
        {regularUsers.length === 0 || data.properties.length === 0 ? <p className="muted">Für Berechtigungen müssen Benutzer und Ferienwohnungen vorhanden sein.</p> : (
          <div className="admin-grants">
            {regularUsers.map((user) => <article className="admin-grant-user" key={user.id}>
              <div><strong>{user.name}</strong><small>{user.email}</small></div>
              {data.properties.map((property) => {
                if (property.user_id === user.id) {
                  return <div className="admin-grant-row" key={property.id}><span>{property.name}</span><strong className="admin-owner-access">Eigentümer · Lesen &amp; Bearbeiten</strong></div>;
                }
                const grant = data.access.find((item) => item.user_id === user.id && item.property_id === property.id)
                  ?? { user_id: user.id, property_id: property.id, can_view: false, can_edit: false };
                const key = `grant-${user.id}-${property.id}`;
                return <div className="admin-grant-row" key={property.id}>
                  <span>{property.name}</span>
                  <label><input type="checkbox" checked={grant.can_view} onChange={(event) => updateGrant(user.id, property.id, { can_view: event.target.checked })} /> Lesen</label>
                  <label><input type="checkbox" checked={grant.can_edit} onChange={(event) => updateGrant(user.id, property.id, { can_edit: event.target.checked })} /> Bearbeiten</label>
                  <button className="button button-light" disabled={saving === key} onClick={() => void saveGrant(grant)}>{saving === key ? '…' : 'Speichern'}</button>
                </div>;
              })}
            </article>)}
          </div>
        )}
      </section>
    </div>
  );
}

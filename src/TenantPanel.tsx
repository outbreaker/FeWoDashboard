import { useEffect, useRef, useState } from 'react';
import { api, Tenant, TenantRole, tenantRoleLabels, User } from './api';

interface Member { id: number; name: string; email: string; role: TenantRole }
interface Invitation { id: number; role: TenantRole; created_at: string; expires_at: string; expired: boolean; used_at: string | null; revoked_at: string | null }
interface InvitationSettings { sender_email: string; email_template: string; subject: string }
interface InvitationDetail { id: number; role: TenantRole; created_at: string; used_at: string | null; revoked_at: string | null; recipient_email: string | null; sender_email: string | null; sender_name: string | null; subject: string | null; email_template: string | null; tenant_name: string | null; link_base: string | null; code: string | null }
const roleOptions = (['viewer', 'user', 'owner'] as const).map((role) => <option key={role} value={role}>{tenantRoleLabels[role]}</option>);

export default function TenantPanel({ tenants, user, onChange, onError, onLabelChanged }: {
  tenants: Tenant[]; user: User; onChange: () => Promise<void>; onError: (message: string) => void;
  onLabelChanged: (tenantId: number, label: string, newLabel?: string) => void;
}) {
  const [managingId, setManagingId] = useState<number | null>(null);
  const [labelTenantId, setLabelTenantId] = useState<number | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [code, setCode] = useState('');
  const [invitationLink, setInvitationLink] = useState('');
  const [emailSent, setEmailSent] = useState(false);
  const [invitationSettings, setInvitationSettings] = useState<InvitationSettings>({ sender_email: '', email_template: '', subject: '' });
  const [settingsReady, setSettingsReady] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState('');
  const settingsRequest = useRef(0);
  const [detail, setDetail] = useState<InvitationDetail | null>(null);
  const detailRequest = useRef(0);
  const managingSectionRef = useRef<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const isAdmin = user.role === 'admin';
  const managing = tenants.find((tenant) => tenant.id === managingId && (isAdmin || tenant.role === 'owner'));
  const labelTenant = tenants.find((tenant) => tenant.id === labelTenantId && tenant.status === 'active' && (tenant.role === 'owner' || tenant.role === 'user'));
  const fail = (issue: unknown) => onError(issue instanceof Error ? issue.message : 'Mandantenverwaltung fehlgeschlagen.');

  useEffect(() => {
    detailRequest.current++;
    setMembers([]);
    setInvitations([]);
    setSettingsReady(false);
    if (!managing) return;
    let active = true;
    Promise.all([
      api<{ members: Member[] }>(`/tenants/${managing.id}/members`),
      managing.status === 'active' ? api<{ invitations: Invitation[] }>(`/tenants/${managing.id}/invitations`) : Promise.resolve({ invitations: [] }),
      api<InvitationSettings>(`/tenants/${managing.id}/invitation-settings`),
    ]).then(([memberData, invitationData, settings]) => {
      if (active) { setMembers(memberData.members); setInvitations(invitationData.invitations); setInvitationSettings(settings); setSettingsReady(true); }
    }).catch((issue) => { if (active) fail(issue); });
    return () => { active = false; };
  }, [managing]);
  useEffect(() => {
    settingsRequest.current++;
    setSettingsMessage('');
    setCode('');
    setInvitationLink('');
    setEmailSent(false);
    setDetail(null);
    setInvitationSettings({ sender_email: '', email_template: '', subject: '' });
  }, [managingId]);
  useEffect(() => {
    if (managingId !== null) managingSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [managingId]);

  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); await onChange(); } catch (issue) { fail(issue); } finally { setBusy(false); }
  };
  const invitationDefault = async (field: 'sender_email' | 'email_template' | 'subject', save: boolean) => {
    if (!managing) return;
    const request = settingsRequest.current;
    setBusy(true);
    setSettingsMessage('');
    try {
      if (save) {
        await api(`/tenants/${managing.id}/invitation-settings`, 'PUT', { [field]: invitationSettings[field] });
      } else {
        const settings = await api<InvitationSettings>(`/tenants/${managing.id}/invitation-settings`);
        if (request === settingsRequest.current) setInvitationSettings((current) => ({ ...current, [field]: settings[field] }));
      }
      if (request === settingsRequest.current) setSettingsMessage(save ? 'Als Default gespeichert.' : 'Default geladen.');
    } catch (issue) { if (request === settingsRequest.current) fail(issue); } finally { setBusy(false); }
  };
  const openTenantManagement = (tenantId: number) => {
    if (managingId === tenantId) managingSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else setManagingId(tenantId);
  };
  const createOrJoin = (event: React.FormEvent<HTMLFormElement>, join: boolean) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void perform(async () => {
      await api(join ? '/tenants/join' : '/tenants', 'POST', join ? { invitation_code: data.get('invitation_code') } : { name: data.get('name') });
      form.reset();
    });
  };
  const detailUrl = (invitation: InvitationDetail) => {
    if (!invitation.code) return '';
    const url = new URL(invitation.link_base || window.location.href, window.location.origin);
    url.search = '';
    url.hash = '';
    url.searchParams.set('invite', invitation.code);
    return url.toString();
  };
  return <div className="admin-panel">
    <section className="panel admin-section">
      <div className="panel-heading"><div><span className="eyebrow">DEINE ARBEITSBEREICHE</span><h2>Mandanten</h2></div><button className="button button-light" disabled={busy} onClick={() => void perform(async () => {})}>Aktualisieren</button></div>
      <p className="muted">Eigentümer verwalten Mitglieder und legen Ferienwohnungen an. Bearbeiter bearbeiten bestehende Wohnungen, Dokumente und Berichte. Betrachter haben ausschließlich Lesezugriff.</p>
      {isAdmin && <p className="muted">Als Plattform-Administrator kannst du alle Mandanten und Mitglieder verwalten. Zugriff auf Wohnungen, Buchungen, Kredite, Dokumente und Finanzen erhältst du nur durch eine zusätzliche Eigentümer-, Bearbeiter- oder Betrachter-Mitgliedschaft.</p>}
      <div className="table-scroll"><table><thead><tr><th>Mandant</th><th>Status</th><th>Deine Rolle</th><th /></tr></thead><tbody>{tenants.map((tenant) => <tr key={tenant.id}><td>{tenant.name}</td><td>{tenant.status === 'active' ? 'Aktiv' : 'Gesperrt'}</td><td>{tenant.role ? tenantRoleLabels[tenant.role] : 'Admin (Plattform)'}</td><td><div className="tenant-table-actions">
        {(tenant.role === 'owner' || isAdmin) && <button type="button" className="icon-button" title="Mandant verwalten" aria-label={`Mandant ${tenant.name} verwalten`} onClick={() => openTenantManagement(tenant.id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m16 4 4 4 M4 20l4-.8L19 8l-3-3L5 16z M14.5 6.5l3 3" /></svg></button>}
        {tenant.status === 'active' && (tenant.role === 'owner' || tenant.role === 'user') && <button type="button" className="button button-light" title="Labels verwalten (umbenennen und löschen)" aria-label={`Labels für ${tenant.name} verwalten`} onClick={() => setLabelTenantId(tenant.id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12V4h8l10 10-7 7z M7.5 8h.01" /></svg> Labels</button>}
      </div></td></tr>)}</tbody></table></div>
      {tenants.length === 0 && <p>Noch kein Mandant zugeordnet. Erstelle einen Mandanten oder verwende einen Einladungscode.</p>}
      <div className="tenant-forms">
        <form className="modal-form" onSubmit={(event) => createOrJoin(event, false)}><h3>Neuen Mandanten erstellen</h3><label>Mandantenname<input name="name" required maxLength={160} /></label><button className="button button-dark" disabled={busy}>Erstellen &amp; Eigentümer werden</button></form>
        <form className="modal-form" onSubmit={(event) => createOrJoin(event, true)}><h3>Einladung annehmen</h3><label>Einmalcode<input name="invitation_code" required minLength={64} maxLength={64} autoComplete="off" /></label><button className="button button-dark" disabled={busy}>Mandant beitreten</button></form>
      </div>
    </section>
    {labelTenant && <TenantLabels key={labelTenant.id} tenant={labelTenant} onClose={() => setLabelTenantId(null)} onChanged={onLabelChanged} />}
    {managing && <section className="panel admin-section" key={managing.id} ref={managingSectionRef}>
      <div className="panel-heading"><h2>{managing.name} verwalten</h2><button className="text-button" onClick={() => setManagingId(null)}>Schließen</button></div>
      <form className="modal-form" onSubmit={(event) => {
        event.preventDefault();
        const name = new FormData(event.currentTarget).get('name');
        void perform(async () => { await api(`/tenants/${managing.id}`, 'PUT', { name }); });
      }}><label>Mandantenname<input key={managing.name} name="name" defaultValue={managing.name} maxLength={160} required /></label><button className="button button-light" disabled={busy}>Namen speichern</button></form>
      {isAdmin && <div className="feature-actions tenant-actions">
        <button className="button button-light" disabled={busy} onClick={() => void perform(async () => {
          await api(`/tenants/${managing.id}`, 'PUT', { name: managing.name, status: managing.status === 'active' ? 'suspended' : 'active' });
        })}>{managing.status === 'active' ? 'Mandant sperren' : 'Mandant entsperren'}</button>
        <button className="button button-light" disabled={busy} onClick={() => {
          if (window.confirm(`Mandant „${managing.name}“ mit allen Ferienwohnungen, Daten und Dokumenten endgültig löschen? Benutzerkonten bleiben erhalten.`)) {
            void perform(async () => { await api(`/tenants/${managing.id}`, 'DELETE'); setManagingId(null); });
          }
        }}>Mandant endgültig löschen</button>
      </div>}
      <h3>Mitglieder</h3>
      <div className="table-scroll"><table><thead><tr><th>Benutzer</th><th>Mandantenrolle</th><th /></tr></thead><tbody>{members.map((member) => <tr key={member.id}>
        <td><strong>{member.name}</strong><br /><small>{member.email}</small></td>
        <td><select aria-label={`Mandantenrolle ${member.name}`} value={member.role} disabled={busy} onChange={(event) => {
          const role = event.target.value;
          void perform(async () => { await api(`/tenants/${managing.id}/members/${member.id}`, 'PUT', { role }); });
        }}>{roleOptions}</select></td>
        <td><button className="text-button" disabled={busy} onClick={() => {
          if (window.confirm(`${member.name} aus diesem Mandanten entfernen?`)) void perform(async () => { await api(`/tenants/${managing.id}/members/${member.id}`, 'DELETE'); });
        }}>Entfernen</button></td>
      </tr>)}</tbody></table></div>
      {managing.status === 'active' && <>
        <h3>Einladungen</h3>
        <details className="invitation-create">
        <summary className="button button-light">Einladung erstellen</summary>
        <div className="invitation-create-content">
        <form className="modal-form" onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          const role = data.get('role');
          const email = data.get('email');
          const senderName = data.get('sender_name');
          void perform(async () => {
            const result = await api<{ code: string; email_sent: boolean }>(`/tenants/${managing.id}/invitations`, 'POST', {
              role, email, sender_email: invitationSettings.sender_email,
              email_template: invitationSettings.email_template, subject: invitationSettings.subject, sender_name: senderName,
            });
            const url = new URL(window.location.href);
            url.search = '';
            url.hash = '';
            url.searchParams.set('invite', result.code);
            setCode(result.code);
            setInvitationLink(url.toString());
            setEmailSent(result.email_sent);
          });
        }}>
          <label>Rolle für neue Mitglieder<select name="role" defaultValue="user">{roleOptions}</select></label>
          <label>E-Mail-Adresse (optional)<input name="email" type="email" autoComplete="email" maxLength={254} /></label>
          <div className="invitation-field">
            <label>Betreff (optional)<input name="subject" type="text" maxLength={200} disabled={busy || !settingsReady} value={invitationSettings.subject} onChange={(event) => { setSettingsMessage(''); setInvitationSettings({ ...invitationSettings, subject: event.target.value }); }} /><small>Leer lassen für den Standardbetreff.</small></label>
            <div className="invitation-field-actions">
              <button type="button" className="button button-light" disabled={busy || !settingsReady} onClick={() => void invitationDefault('subject', true)}>Betreff als Default speichern</button>
              <button type="button" className="button button-light" disabled={busy || !settingsReady} onClick={() => void invitationDefault('subject', false)}>Betreff-Default laden</button>
            </div>
          </div>
          <label>Absendername (optional)<input name="sender_name" type="text" maxLength={120} autoComplete="organization" /><small>Wird zusammen mit der Absenderadresse angezeigt.</small></label>
          <div>
            <label htmlFor="invitation-sender">Absender-E-Mail-Adresse</label>
            <div className="invitation-sender-row">
              <input id="invitation-sender" type="email" autoComplete="email" maxLength={254} required disabled={busy || !settingsReady} value={invitationSettings.sender_email} onChange={(event) => { setSettingsMessage(''); setInvitationSettings({ ...invitationSettings, sender_email: event.target.value }); }} />
              <button type="button" className="button button-light" disabled={busy || !settingsReady} onClick={() => void invitationDefault('sender_email', true)}>Als Default speichern</button>
            </div>
            <small>Eine Absender-E-Mail-Adresse ist erforderlich.</small>
          </div>
          <div className="invitation-field">
            <label>Text für diese Einladung<textarea rows={8} maxLength={10000} disabled={busy || !settingsReady} value={invitationSettings.email_template} onChange={(event) => { setSettingsMessage(''); setInvitationSettings({ ...invitationSettings, email_template: event.target.value }); }} /><small>Platzhalter: {'{tenant}'}, {'{recipient}'}, {'{link}'} (erforderlich). Ein leerer Text verwendet die Standardvorlage.</small></label>
            <div className="invitation-field-actions">
              <button type="button" className="button button-light" disabled={busy || !settingsReady} onClick={() => void invitationDefault('email_template', true)}>Text als Default speichern</button>
              <button type="button" className="button button-light" disabled={busy || !settingsReady} onClick={() => void invitationDefault('email_template', false)}>Text-Default laden</button>
            </div>
          </div>
          {settingsMessage && <p className="success-message" role="status">{settingsMessage}</p>}
          <button className="button button-dark" disabled={busy || !settingsReady}>Einladungslink erzeugen</button>
        </form>
          {code && <>
            <label className="invitation-code">Einmalcode – wird nur einmal angezeigt<input readOnly value={code} onFocus={(event) => event.target.select()} /></label>
            <label className="invitation-code">Einladungslink – sieben Tage gültig<input readOnly value={invitationLink} onFocus={(event) => event.target.select()} /></label>
            {emailSent && <p className="success-message" role="status">Die Einladung wurde per E-Mail versendet.</p>}
          </>}
        </div>
        </details>
          <div className="table-scroll"><table><thead><tr><th>Erstellt</th><th>Gültig bis</th><th>Rolle</th><th>Status</th><th /></tr></thead><tbody>{invitations.map((invitation) => <tr key={invitation.id}><td><button className="text-button" disabled={busy} onClick={() => {
            setDetail(null);
            const request = ++detailRequest.current;
            void api<{ invitation: InvitationDetail }>(`/tenants/${managing.id}/invitations/${invitation.id}`).then((result) => { if (request === detailRequest.current) setDetail(result.invitation); }).catch((issue) => { if (request === detailRequest.current) fail(issue); });
          }}>{new Intl.DateTimeFormat('de-DE').format(new Date(invitation.created_at.replace(' ', 'T')))}</button></td><td>{new Intl.DateTimeFormat('de-DE').format(new Date(invitation.expires_at.replace(' ', 'T')))}</td><td>{tenantRoleLabels[invitation.role]}</td><td>{invitation.used_at ? 'Verbraucht' : invitation.revoked_at ? 'Widerrufen' : invitation.expired ? 'Abgelaufen' : 'Offen'}</td><td>{!invitation.used_at && (invitation.revoked_at ? <button className="text-button" disabled={busy} onClick={() => {
            if (window.confirm('Diese widerrufene Einladung endgültig löschen?')) void perform(async () => { await api(`/tenants/${managing.id}/invitations/${invitation.id}`, 'DELETE'); });
          }}>Löschen</button> : <button className="text-button" disabled={busy} onClick={() => void perform(async () => { await api(`/tenants/${managing.id}/invitations/${invitation.id}`, 'DELETE'); })}>Widerrufen</button>)}</td></tr>)}</tbody></table></div>
          {detail && <div className="modal-form">
            <h4>Einladung vom {new Intl.DateTimeFormat('de-DE').format(new Date(detail.created_at.replace(' ', 'T')))}</h4>
            <p>Rolle: {tenantRoleLabels[detail.role]}</p>
            {detail.email_template === null ? <p>Für ältere Einladungen wurden Link und E-Mail-Daten nicht gespeichert. Bitte erstelle bei Bedarf eine neue Einladung.</p> : <>
              <label>Empfänger-Adresse<input readOnly value={detail.recipient_email || 'Keine E-Mail versendet'} /></label>
              <label>Absender-Adresse<input readOnly value={detail.sender_email || 'Keine Absenderadresse gespeichert'} /></label>
              <label>Absendername<input readOnly value={detail.sender_name ?? 'Für ältere Einladungen nicht gespeichert'} /></label>
              <label>Betreff<input readOnly value={detail.subject ?? 'Für ältere Einladungen nicht gespeichert'} /></label>
              <label>Einladungslink<input readOnly value={detailUrl(detail) || 'Link nicht verfügbar'} onFocus={(event) => event.target.select()} /></label>
              <label>E-Mail-Text<textarea readOnly rows={8} value={detail.email_template.replace(/\{tenant\}|\{recipient\}|\{link\}/g, (key) => ({ '{tenant}': detail.tenant_name ?? '', '{recipient}': detail.recipient_email ?? '', '{link}': detailUrl(detail) || '[Link nicht verfügbar]' }[key] ?? key))} /></label>
            </>}
            <button type="button" className="text-button" onClick={() => { detailRequest.current++; setDetail(null); }}>Details schließen</button>
          </div>}
      </>}
    </section>}
  </div>;
}

function TenantLabels({ tenant, onClose, onChanged }: {
  tenant: Tenant; onClose: () => void; onChanged: (tenantId: number, label: string, newLabel?: string) => void;
}) {
  const [labels, setLabels] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [editingLabel, setEditingLabel] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void api<{ labels: string[] }>(`/tenants/${tenant.id}/labels`).then((result) => {
      if (active) setLabels(result.labels);
    }).catch((issue) => {
      if (active) setError(issue instanceof Error ? issue.message : 'Labels konnten nicht geladen werden.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [tenant.id, reload]);

  const remove = async (label: string) => {
    if (deleting || !window.confirm(`Label „${label}“ aus allen Buchungen dieses Mandanten entfernen? Die Buchungen selbst werden nicht gelöscht.`)) return;
    setDeleting(true);
    setError('');
    try {
      await api(`/tenants/${tenant.id}/labels`, 'DELETE', { label });
      if (mounted.current) setLabels((current) => current.filter((item) => item !== label));
      onChanged(tenant.id, label);
    } catch (issue) {
      if (mounted.current) setError(issue instanceof Error ? issue.message : 'Label konnte nicht gelöscht werden.');
    } finally {
      if (mounted.current) setDeleting(false);
    }
  };

  const rename = async (label: string) => {
    const newLabel = renameValue.trim();
    if (renaming || !newLabel || newLabel === label || /\s/u.test(newLabel) || newLabel.length > 100) return;
    setRenaming(true);
    setError('');
    try {
      const result = await api<{ labels: string[] }>(`/tenants/${tenant.id}/labels`, 'PUT', { label, new_label: newLabel });
      if (mounted.current) {
        setLabels(result.labels);
        setEditingLabel(null);
      }
      onChanged(tenant.id, label, newLabel);
    } catch (issue) {
      if (mounted.current) setError(issue instanceof Error ? issue.message : 'Label konnte nicht umbenannt werden.');
    } finally {
      if (mounted.current) setRenaming(false);
    }
  };

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal tenant-label-modal" role="dialog" aria-modal="true" aria-labelledby="tenant-label-title">
      <button type="button" className="modal-close" onClick={onClose} aria-label="Schließen">×</button>
      <span className="eyebrow">MANDANTENVERWALTUNG</span>
      <h2 id="tenant-label-title">Labels – {tenant.name}</h2>
    <p className="muted">Beim Löschen wird das Label aus allen Buchungen dieses Mandanten entfernt. Die Buchungen bleiben erhalten.</p>
    {loading && <p role="status">Labels werden geladen …</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {error && !deleting && <button className="button button-light" onClick={() => setReload((value) => value + 1)}>Labels erneut laden</button>}
    {!loading && !error && labels.length === 0 && <p>Keine Labels vorhanden.</p>}
    {!loading && labels.length > 0 && <div className="table-scroll"><table><thead><tr><th>Label</th><th /></tr></thead><tbody>{labels.map((label) => <tr key={label}><td>{editingLabel === label
      ? <form className="tenant-label-rename" onSubmit={(event) => { event.preventDefault(); void rename(label); }}>
        <input aria-label={`Neuer Name für ${label}`} autoFocus maxLength={100} value={renameValue} onChange={(event) => setRenameValue(event.target.value)} />
        <button type="submit" className="icon-button" title="Umbenennen speichern" aria-label={`Umbenennung von ${label} speichern`} disabled={renaming || !renameValue.trim() || /\s/u.test(renameValue.trim())}>✓</button>
        <button type="button" className="icon-button" title="Umbenennen abbrechen" aria-label={`Umbenennung von ${label} abbrechen`} disabled={renaming} onClick={() => setEditingLabel(null)}>×</button>
      </form>
      : label}</td><td><div className="tenant-label-actions">
        <button type="button" className="icon-button" title="Label umbenennen" aria-label={`Label ${label} umbenennen`} disabled={deleting || renaming} onClick={() => { setEditingLabel(label); setRenameValue(label); setError(''); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m16 4 4 4 M4 20l4-.8L19 8l-3-3L5 16z M14.5 6.5l3 3" /></svg></button>
        <button type="button" className="icon-button" title="Label löschen" aria-label={`Label ${label} löschen`} disabled={deleting || renaming} onClick={() => void remove(label)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16 M10 11v6 M14 11v6 M6 7l1 14h10l1-14 M9 7V4h6v3" /></svg></button>
      </div></td></tr>)}</tbody></table></div>}
    </section>
  </div>;
}

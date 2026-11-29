import { useCallback, useEffect, useState } from 'react'
import { Paperclip } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { onDocumentsChanged } from '../Services/documentEvents'
import { openDocument } from '../Services/documentsApi'
import { refreshRequirementProgress } from '../Services/ProfileServiceV2'
import ProofBlock from './section/ProofBlock'
import RequirementStatus from './section/RequirementStatus'
import FileIcon from './section/FileIcon'
import './ApplicationChecklist.css'

// Public viewers only receive public file links. Requirement rows themselves are
// not public under the existing policies, so do not query or invent statuses.
export default function ApplicationChecklist({ application, userId, readOnly = false, publicMode = false, refreshToken = 0 }) {
  const [rows, setRows] = useState([])
  const [counts, setCounts] = useState({})
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(!publicMode)
  const [busy, setBusy] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (publicMode) return undefined
    let alive = true
    Promise.all([
      supabase.from('application_requirements').select('id,req_key,label,status,meta,sort_order').eq('user_id', userId).eq('application_id', application.id).order('sort_order'),
      supabase.from('document_links').select('label').eq('user_id', userId).eq('application_id', application.id),
    ]).then(([requirements, links]) => {
      if (!alive) return
      if (requirements.error || links.error) throw requirements.error || links.error
      const next = {}
      for (const link of links.data || []) next[link.label] = (next[link.label] || 0) + 1
      setRows(requirements.data || []); setCounts(next); setError(''); setLoading(false)
    }).catch((cause) => { if (alive) { setError(cause?.message || 'Could not load the checklist.'); setLoading(false) } })
    return () => { alive = false }
  }, [application.id, userId, publicMode, revision, refreshToken])
  useEffect(() => publicMode ? undefined : onDocumentsChanged(() => setRevision((v) => v + 1)), [publicMode])
  const setStatus = useCallback(async (row, status) => {
    setBusy(row.req_key); setError('')
    const previous = row.status
    setRows((current) => current.map((r) => r.req_key === row.req_key ? { ...r, status } : r))
    try {
      const { error: saveError } = await supabase.from('application_requirements').upsert({ user_id: userId, application_id: application.id, req_key: row.req_key, label: row.label, status }, { onConflict: 'application_id,req_key' })
      if (saveError) throw saveError
    } catch (cause) { setRows((current) => current.map((r) => r.req_key === row.req_key ? { ...r, status: previous } : r)); setError(cause?.message || 'Could not save the status.'); setBusy(''); return }
    try { await refreshRequirementProgress(userId, application.id) }
    catch { setError('Status saved, but progress could not be refreshed.') }
    finally { setBusy('') }
  }, [userId, application.id])
  if (publicMode) {
    const groups = Object.entries(application.documents || {})
    return <section className="application-checklist" aria-label="Public application files">{groups.length ? groups.map(([key, files]) => <div className="application-checklist__row" key={key}><strong>{key.replaceAll('_', ' ')}</strong>{files.map((file) => <button type="button" className="application-checklist__file" key={file.id} onClick={() => openDocument(file).catch(() => setError('Could not open this file.'))}><FileIcon doc={file} />{file.title || file.name}</button>)}</div>) : <p>No public files.</p>}{error && <p role="alert">{error}</p>}</section>
  }
  const done = rows.filter((row) => ['done', 'submitted', 'waived'].includes(row.status)).length
  return <section className="application-checklist" aria-label="Application checklist">
    {loading && <p role="status">Loading checklist…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && <><div className="application-checklist__progress"><strong>{done} of {rows.length} done</strong><progress value={done} max={rows.length || 1} /></div>
      {!rows.length && <p>No checklist items yet.</p>}
      {rows.map((row) => <div className="application-checklist__row" key={row.id}>
        <div className="application-checklist__line"><RequirementStatus value={row.status} label={`${row.label} status`} readOnly={readOnly} disabled={Boolean(busy)} onChange={(status) => setStatus(row, status)} /><strong>{row.label}</strong><span className="application-checklist__count"><Paperclip size={14} /> {counts[row.req_key] || 0}</span></div>
        {!readOnly && <ProofBlock section="application" itemId={application.id} userId={userId} label={row.req_key} title="Files" allowVisibility />}
        {readOnly && (application.documents?.[row.req_key] || []).map((file) => <button type="button" className="application-checklist__file" key={file.id} onClick={() => openDocument(file).catch(() => setError('Could not open this file.'))}><FileIcon doc={file} />{file.title || file.name}</button>)}
      </div>)}
    </>}
  </section>
}

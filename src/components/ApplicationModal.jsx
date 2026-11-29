/**
 * ============================================================================
 * ApplicationModal — Phase 3 (spec §11) — full application workspace
 * ----------------------------------------------------------------------------
 * Legacy fields (university, program, major, term, deadline, status, decision,
 * recommendation, notes, visibility) are KEPT and still written by the store.
 * On top of them, this modal edits every additive Phase 3 column and the five
 * child tables:
 *   application_choices      — ranked programmes (HKU 3 / NTU 5)
 *   application_deadlines    — many deadlines, ORIGINAL zone + Baku conversion
 *   application_requirements — generated checklist → progress_percent cache
 *   interviews               — repeatable, timezone-aware
 *   application_essays       — links to Phase 2 essays + AI-rules notes
 *
 * Top-level fields autosave (debounced); list rows save on discrete actions and
 * on blur, with an explicit "Save changes" fallback in every list. Deadlines
 * keep the legacy `applications.deadline` DATE in sync (original zone date).
 * Portal passwords are NEVER stored — URL + login email + applicant ID only.
 * ============================================================================
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import DatePicker from './section/DatePicker'
import ProofBlock from './section/ProofBlock'
import RequirementStatus from './section/RequirementStatus'
import {
  saveApplication, mapApplicationRow, APPLICATION_COLUMNS, notifyDataChanged,
} from '../store/studentsStore'
import {
  Field, ValidatedInput, ValidatedSelect, CharWordCounter, ConfirmDialog, SortableList,
} from './forms'
import { useAutosave } from '../hooks/useAutosave'
import {
  describeStoredDeadline, utcToZonedInput, zonedInputToUtcIso,
  getStudentTimeZone, defaultTimeZoneForCountry, COMMON_TIME_ZONES,
} from '../utils/timezone'
import { defaultApplicationForm, applicationFormToPayload } from '../utils/applicationPayload'
import {
  DEGREE_LEVELS, TERM_SEASONS, PLATFORMS, ROUNDS, FIT_OPTIONS, DEADLINE_KINDS,
  INTERVIEW_TYPES, AID_POLICIES, AID_PERIODS, CURRENCIES,
  COUNTRIES, labelOf, getProgramChoiceLimit, generateRequirements,
  computeRequirementProgress, essayStatusToRequirementStatus,
} from '../utils/applicationRequirements'
import {
  searchUniversities, fetchApplicationWorkspace,
  newApplicationRowId, saveApplicationChoices, saveApplicationDeadlines,
  saveApplicationRequirements, deleteApplicationRequirements, updateApplicationRequirement, refreshRequirementProgress, saveApplicationInterviews, saveApplicationEssayLinks,
} from '../Services/ProfileServiceV2'
import './profile/MyProfileSection.css'
import './ApplicationModal.css'

const TABS = [
  { key: 'checklist', label: 'Checklist' },
  { key: 'deadlines', label: 'Dates' },
  { key: 'basics', label: 'Details' },
  { key: 'decision', label: 'Decision & aid' },
]

const CHECKLIST_GROUPS = ['Essays', 'Tests & English', 'School documents', 'Recommendations', 'Financial aid', 'Other']
function requirementGroup(row) {
  if (!row.meta?.generated) return row.meta?.group || 'Other'
  const key = row.reqKey || ''
  if (/scholarship|css_profile|idoc|financial_aid|aid_docs/.test(key)) return 'Financial aid'
  if (/essay|supplement|statement|piq/.test(key)) return 'Essays'
  if (/test|sat|act|ielts|toefl|english/.test(key)) return 'Tests & English'
  if (/transcript|school_report|translation|passport|predicted|mid_year/.test(key)) return 'School documents'
  if (/^rec_|recommendation|reference/.test(key)) return 'Recommendations'
  return 'Other'
}
const ITEM_SUGGESTIONS = ['Supplement essay', 'Scholarship essay', 'CSS Profile', 'IDOC', 'Official SAT score sent', 'English test sent', 'Mid-year report', 'Portfolio', 'Certified translation', 'Other']

const STATUS_OPTIONS = ['Not Started', 'In Progress', 'Submitted', 'Accepted', 'Rejected', 'Deferred', 'Waitlisted']
const DECISION_OPTIONS = ['Pending', 'Accepted', 'Rejected', 'Deferred', 'Waitlisted']
const RECOMMENDATION_OPTIONS = ['Pending', 'Submitted', 'Not Required']
const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ key: c, label: c }))
const SEASON_OPTIONS = TERM_SEASONS.map((s) => ({ key: s, label: s }))

const urlError = (v) => (v && !/^https?:\/\/\S+\.\S+/.test(v) ? 'Enter a full URL starting with https://' : '')
const emailError = (v) => (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? 'Enter a valid email address' : '')
const yearError = (v) => (v && (!/^\d{4}$/.test(String(v)) || Number(v) < 2000 || Number(v) > 2100) ? 'Use a 4-digit year between 2000 and 2100' : '')
const rateError = (v) => (v !== '' && v != null && (Number(v) < 0 || Number(v) > 100) ? 'Acceptance rate is a percentage between 0 and 100' : '')
const moneyError = (v) => (v !== '' && v != null && Number(v) < 0 ? 'Amount cannot be negative' : '')

function rowToForm(row) {
  const b = mapApplicationRow(row)
  const reply = b.replyDeadlineAt
    ? utcToZonedInput(b.replyDeadlineAt, b.replyDeadlineTz || 'UTC')
    : { date: '', time: '' }
  return {
    ...defaultApplicationForm(),
    ...b,
    decisionAtDate: b.decisionAt ? String(b.decisionAt).slice(0, 10) : '',
    committedAtDate: b.committedAt ? String(b.committedAt).slice(0, 10) : '',
    replyDeadlineDate: reply.date,
    replyDeadlineTime: reply.time,
    replyDeadlineTz: b.replyDeadlineTz || '',
    country: b.country || '',
  }
}

const choiceFromRow = (r) => ({
  id: r.id, programName: r.program_name || '', programCode: r.program_code || '',
  major: r.major || '', minor: r.minor || '',
})
const deadlineFromRow = (r) => {
  const p = utcToZonedInput(r.due_at, r.original_timezone || 'UTC')
  return {
    id: r.id, kind: r.kind || 'application', label: r.label || '',
    date: p.date, time: p.time, originalTimezone: r.original_timezone || 'UTC',
    dueAtIso: r.due_at || null,
  }
}
const requirementFromRow = (r) => ({
  id: r.id, reqKey: r.req_key, label: r.label, status: r.status || 'not_started',
  meta: r.meta || {}, sortOrder: r.sort_order || 0,
})
const interviewFromRow = (r) => {
  const p = r.scheduled_at
    ? utcToZonedInput(r.scheduled_at, r.original_timezone || 'UTC')
    : { date: '', time: '' }
  return {
    id: r.id, date: p.date, time: p.time,
    originalTimezone: r.original_timezone || 'UTC',
    interviewType: r.interview_type || '', interviewer: r.interviewer || '',
    prepNotes: r.prep_notes || '', thankYouSentOn: r.thank_you_sent_on || '',
  }
}
const linkFromRow = (r) => ({
  id: r.id, essayId: r.essay_id, aiRulesNote: r.ai_rules_note || '',
})

const countryKey = (id) => `apptrack.app_country.${id}`
function readCountry(id) {
  try { return localStorage.getItem(countryKey(id)) || '' } catch { return '' }
}


const nextRow = (list, index, patch) => list.map((r, i) => (i === index ? { ...r, ...patch } : r))
const without = (list, index) => list.filter((_, i) => i !== index)

/* ─────────────────────────── small presentational pieces ───────────────── */

function Card({ title, sub, actions, children }) {
  return (
    <section className="mps-card am-card">
      {(title || actions) && (
        <div className="mps-card__head">
          <div><h3>{title}</h3>{sub && <p className="mps-card__sub">{sub}</p>}</div>
          {actions && <div className="mps-card__meta">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

function SaveStatus({ saving, savedAt, error }) {
  if (error) return <span className="mps-status mps-status--error" title={String(error.message || error)}>Save failed</span>
  if (saving) return <span className="mps-status mps-status--saving">Saving…</span>
  if (savedAt) return <span className="mps-status mps-status--saved">Saved</span>
  return <span className="mps-status mps-status--idle">Autosave on</span>
}

function Check({ label, checked, onChange, hint }) {
  return (
    <label className="am-check">
      <input type="checkbox" checked={Boolean(checked)} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
      {hint && <small>{hint}</small>}
    </label>
  )
}

function Area({ label, value, onChange, onBlur, rows = 3, hint, counter, placeholder }) {
  return (
    <Field label={label} hint={hint}>
      {({ id }) => (
        <>
          <textarea id={id} value={value || ''} rows={rows} placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />
          {counter && <CharWordCounter value={value || ''} compact />}
        </>
      )}
    </Field>
  )
}

function ZoneField({ label, value, onChange, onBlur }) {
  return (
    <Field label={label} hint="Original university time zone (IANA), e.g. Asia/Hong_Kong">
      {({ id }) => (
        <input id={id} list="am-tz-list" value={value || ''} placeholder="Asia/Baku"
          onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />
      )}
    </Field>
  )
}

function DeadlineSummary({ row, studentTz }) {
  const dueAt = zonedInputToUtcIso(row.date, row.time, row.originalTimezone || 'UTC')
  if (!dueAt) return <p className="am-hint">Add a date and time to see the Baku conversion.</p>
  const d = describeStoredDeadline({ due_at: dueAt, original_timezone: row.originalTimezone || 'UTC' }, studentTz)
  if (!d) return <p className="am-hint">Check the time zone — this one is not recognised.</p>
  return (
    <div className="am-dl-summary">
      <span>🏫 {d.originalText}</span>
      <span>📍 {d.localText} <b>(your time)</b></span>
      <span className={d.isUrgent ? 'am-urgent' : ''}>⏳ {d.countdownText}</span>
      {d.dayShift !== 0 && (
        <span className="mps-warning">⚠️ Different day in your time zone ({d.dayShift > 0 ? 'next day' : 'previous day'}) — plan around the ORIGINAL time.</span>
      )}
    </div>
  )
}

function ListFooter({ state, onSave }) {
  if (!state?.error) return null
  return <div className="am-list-foot"><span className="am-error">{state.error}</span><button type="button" className="mps-btn mps-btn--ghost" onClick={state.retry || onSave}>Retry</button></div>
}

/* ───────────────────────────────── modal ───────────────────────────────── */

export default function ApplicationModal({
  open, userId, studentId, application, onClose, onSave, profileTimeZone,
  applyingLevel = '', financialAid = false, initialTab = 'checklist',
}) {
  const ownerId = userId || studentId || ''
  const [appId, setAppId] = useState(application?.id || null)
  const [tab, setTab] = useState('basics')
  const [form, setForm] = useState(defaultApplicationForm)
  const [loadedFor, setLoadedFor] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const [quickAid, setQuickAid] = useState(Boolean(financialAid))
  const [quickDeadline, setQuickDeadline] = useState('')
  const [countryError, setCountryError] = useState('')
  const [platformEdited, setPlatformEdited] = useState(false)
  const visitedTabs = useRef(new Set())
  const createdRef = useRef(false)
  const createWritesRef = useRef(null)
  const [matches, setMatches] = useState([])

  const [choices, setChoices] = useState([])
  const [deadlines, setDeadlines] = useState([])
  const [requirements, setRequirements] = useState([])
  const [interviews, setInterviews] = useState([])
  const [essayLinks, setEssayLinks] = useState([])
  const [essayOptions, setEssayOptions] = useState([])
  const [listState, setListState] = useState({})
  const [confirm, setConfirm] = useState(null)
  const [fadingRows, setFadingRows] = useState([])
  const [checkFilter, setCheckFilter] = useState('all')
  const [hideOptional, setHideOptional] = useState(false)
  const [addingRequirement, setAddingRequirement] = useState(false)
  const [newRequirementLabel, setNewRequirementLabel] = useState('')

  const studentTz = useMemo(() => getStudentTimeZone(profileTimeZone), [profileTimeZone])
  const loadKey = appId || 'new'
  const loaded = loadedFor === loadKey
  const choiceRule = useMemo(() => getProgramChoiceLimit(form.university), [form.university])
  const progress = useMemo(() => computeRequirementProgress(requirements), [requirements])

  /* ---- load the whole workspace (all setState inside async callbacks) ---- */
  useEffect(() => {
    if (!open || !ownerId) return undefined
    let alive = true
    const key = appId || 'new'
    const task = appId
      ? Promise.resolve(createWritesRef.current).then(() => {
        createWritesRef.current = null
        return Promise.all([
        supabase.from('applications').select(APPLICATION_COLUMNS)
          .eq('id', appId).eq('student_id', ownerId).single(),
        fetchApplicationWorkspace(ownerId, appId),
      ]) }).then(async ([rowRes, workspace]) => {
        if (rowRes.error) throw rowRes.error
        const f = rowToForm(rowRes.data)
        let country = f.country
        const legacy = !country && readCountry(appId)
        if (legacy && /^([A-Z]{2}|OTHER)$/.test(legacy)) {
          let query = supabase.from('applications').update({ country: legacy })
            .eq('id', appId).eq('student_id', ownerId)
          query = rowRes.data.country === null ? query.is('country', null) : query.eq('country', '')
          const result = await query.select('country')
          if (result.error) throw result.error
          if (result.data?.length) country = result.data[0].country
          else {
            const current = await supabase.from('applications').select('country').eq('id', appId).eq('student_id', ownerId).single()
            if (current.error) throw current.error
            country = current.data?.country || ''
          }
        }
        return { f, country: country || '', workspace }
      })
      : Promise.resolve({
        f: { ...defaultApplicationForm(), degreeLevel: DEGREE_LEVELS.some((level) => level.key === applyingLevel) ? applyingLevel : 'bachelor', country: '', platform: 'university_portal' },
        country: '',
        workspace: { choices: [], deadlines: [], requirements: [], interviews: [], essayLinks: [], essayOptions: [] },
      })
    task
      .then(({ f, country, workspace }) => {
        if (!alive) return
        if (!appId) { setQuickAid(Boolean(financialAid)); setQuickDeadline(''); setPlatformEdited(false) }
        setForm({ ...f, country })
        setChoices(workspace.choices.map(choiceFromRow))
        setDeadlines(workspace.deadlines.map(deadlineFromRow))
        setRequirements(workspace.requirements.map(requirementFromRow))
        setInterviews(workspace.interviews.map(interviewFromRow))
        setEssayLinks(workspace.essayLinks.map(linkFromRow))
        setEssayOptions(workspace.essayOptions || [])
        setLoadError('')
        if (!createdRef.current) setActionError('')
        setListState({})
        setTab(appId ? (createdRef.current ? 'checklist' : (TABS.some((item) => item.key === initialTab) ? initialTab : initialTab === 'interviews' ? 'deadlines' : 'basics')) : 'basics')
        createdRef.current = false
        setLoadedFor(key)
      })
      .catch((e) => {
        if (!alive) return
        setLoadError(e.message || 'Could not load this application.')
        setLoadedFor(key)
      })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ownerId, appId])

  /* ---- university autocomplete (public reference table) ---- */
  useEffect(() => {
    if (!open) return undefined
    let alive = true
    const timer = setTimeout(() => {
      searchUniversities(form.university, 25)
        .then((rows) => { if (alive) setMatches(rows) })
        .catch(() => { if (alive) setMatches([]) })
    }, 250)
    return () => { alive = false; clearTimeout(timer) }
  }, [open, form.university])

  /* ---- top-level autosave ---- */
  const saveForm = useCallback(async (f) => {
    if (!appId || !ownerId) return
    await saveApplication(ownerId, applicationFormToPayload(f, appId))
  }, [appId, ownerId])
  const { saving, savedAt, error: autosaveError, markDirty, flush } =
    useAutosave(form, saveForm, { enabled: Boolean(open && appId && loaded) })

  const setField = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }))
    markDirty()
    if (key === 'country' && !appId && !platformEdited) setForm((f) => ({ ...f, platform: value === 'US' ? 'common_app' : value === 'GB' ? 'ucas' : 'university_portal' }))
  }

  const handleUniversityChange = (value) => {
    const exact = matches.find((u) => u.name.toLowerCase() === value.trim().toLowerCase())
    setForm((f) => ({
      ...f,
      university: value,
      universityId: exact?.id || null,
      country: exact?.country || f.country,
      platform: !appId && !platformEdited && exact?.country ? (exact.country === 'US' ? 'common_app' : exact.country === 'GB' ? 'ucas' : 'university_portal') : f.platform,
    }))
    markDirty()
  }

  const handleRound = (value) => {
    const round = ROUNDS.find((r) => r.key === value)
    setForm((f) => ({ ...f, round: value || '', isBinding: round?.binding ?? false }))
    markDirty()
  }

  /* ---- child list persistence ---- */
  const setListStatus = (kind, patch) =>
    setListState((s) => ({ ...s, [kind]: { ...(s[kind] || {}), ...patch } }))

  const persist = useCallback(async function saveList(kind, rows, options) {
    if (!appId || !ownerId) return
    setListStatus(kind, { saving: true, error: '' })
    try {
      if (kind === 'choices') {
        await saveApplicationChoices(ownerId, appId, rows, choiceRule.limit)
      } else if (kind === 'deadlines') {
        const { legacyDeadline } = await saveApplicationDeadlines(ownerId, appId, rows)
        setForm((f) => ({ ...f, deadline: legacyDeadline || '' }))
      } else if (kind === 'requirements') {
        if (options?.removedKeys?.length && !options?.generate) {
          await deleteApplicationRequirements(ownerId, appId, options.removedKeys)
          try {
            const pct = await refreshRequirementProgress(ownerId, appId)
            setForm((f) => ({ ...f, progressPercent: pct }))
          } catch {
            setActionError('Item deleted, but progress could not be refreshed.')
          }
        } else if (options?.patch) {
          await updateApplicationRequirement(ownerId, appId, options.key, options.patch)
        } else {
          await saveApplicationRequirements(ownerId, appId, options?.newRows || rows, options)
        }
      } else if (kind === 'interviews') {
        await saveApplicationInterviews(ownerId, appId, rows)
      } else if (kind === 'links') {
        await saveApplicationEssayLinks(ownerId, appId, rows)
      }
      setListStatus(kind, { saving: false, savedAt: Date.now(), error: '' })
      notifyDataChanged('applications')
      return true
    } catch (e) {
      setListStatus(kind, { saving: false, error: e.message || 'Save failed', retry: () => saveList(kind, rows, options) })
      return false
    }
  }, [appId, ownerId, choiceRule.limit])

  const addRow = (kind, row) => {
    const setters = {
      choices: setChoices, deadlines: setDeadlines, requirements: setRequirements,
      interviews: setInterviews, links: setEssayLinks,
    }
    const lists = { choices, deadlines, requirements, interviews, links: essayLinks }
    const next = [...lists[kind], row]
    setters[kind](next)
    if (kind === 'requirements') persist(kind, next, { newRows: [row] })
    else if (kind !== 'deadlines') persist(kind, next)
    else if (row.date && row.time) persist(kind, next)
  }

  const editRow = (kind, index, patch, commit = false) => {
    const lists = { choices, deadlines, requirements, interviews, links: essayLinks }
    const setters = {
      choices: setChoices, deadlines: setDeadlines, requirements: setRequirements,
      interviews: setInterviews, links: setEssayLinks,
    }
    const next = nextRow(lists[kind], index, patch)
    setters[kind](next)
    if (commit) persist(kind, next, kind === 'requirements' ? { key: next[index].reqKey, patch: { meta: next[index].meta } } : undefined)
  }

  const changeRequirementStatus = async function saveRequirementStatus(index, status) {
    const row = requirements[index]
    const previous = row.status
    const next = nextRow(requirements, index, { status })
    setRequirements(next)
    setListStatus('requirements', { saving: true, error: '' })
    try {
      const { error } = await supabase.from('application_requirements').upsert({
        user_id: ownerId, application_id: appId, req_key: row.reqKey, label: row.label, status,
      }, { onConflict: 'application_id,req_key' })
      if (error) throw error
      const progressPercent = computeRequirementProgress(next)
      const progressSave = await supabase.from('applications').update({ progress_percent: progressPercent })
        .eq('id', appId).eq('student_id', ownerId)
      if (progressSave.error) {
        setListStatus('requirements', { saving: false, error: 'Status saved, but progress could not be updated.' })
      } else {
        setForm((current) => ({ ...current, progressPercent }))
        setListStatus('requirements', { saving: false, savedAt: Date.now(), error: '' })
      }
      notifyDataChanged('applications')
    } catch (error) {
      setRequirements((rows) => rows.map((item) => item.reqKey === row.reqKey ? { ...item, status: previous } : item))
      setListStatus('requirements', { saving: false, error: error.message || 'Could not save the requirement status.', retry: () => saveRequirementStatus(index, status) })
    }
  }

  const removeRow = (kind, index, name) => {
    setConfirm({
      title: 'Delete this row?',
      message: `${name || 'This entry'} will be removed from this application.`,
      onConfirm: () => {
        const lists = { choices, deadlines, requirements, interviews, links: essayLinks }
        const setters = {
          choices: setChoices, deadlines: setDeadlines, requirements: setRequirements,
          interviews: setInterviews, links: setEssayLinks,
        }
        const previous = lists[kind]
        const next = without(previous, index)
        const options = kind === 'requirements' ? { removedKeys: [previous[index].reqKey] } : undefined
        const removed = previous[index]
        const token = `${kind}:${removed.id}`
        const remove = async () => {
          setFadingRows((rows) => [...rows, token])
          const saving = persist(kind, next, options)
          await new Promise((resolve) => setTimeout(resolve, 150))
          setters[kind]((rows) => rows.filter((row) => row.id !== removed.id))
          const saved = await saving
          setFadingRows((rows) => rows.filter((value) => value !== token))
          if (!saved) {
            setters[kind]((rows) => {
              if (rows.some((row) => row.id === removed.id)) return rows
              const restored = [...rows]
              restored.splice(Math.min(index, restored.length), 0, removed)
              return restored
            })
            setListStatus(kind, { retry: remove })
          }
        }
        remove()
      },
    })
  }

  /* ---- create / close ---- */
  const handleCreate = async () => {
    if (!form.country) { setCountryError('Pick a country'); return }
    if (!form.university.trim()) { setActionError('University is required.'); return }
    setBusy(true)
    setActionError('')
    try {
      const saved = await onSave(applicationFormToPayload(form, null))
      if (!saved?.id) throw new Error('Application was created but no id was returned.')
      const generated = generateRequirements({ degreeLevel: form.degreeLevel, platform: form.platform, country: form.country, universityName: form.university, financialAid: quickAid })
        .map((g, index) => ({ id: newApplicationRowId(), reqKey: g.req_key, label: g.label, status: g.status || 'not_started', meta: { ...g.meta, generated: true }, sortOrder: index }))
      const requests = [saveApplicationRequirements(ownerId, saved.id, generated)]
      if (quickDeadline) requests.push(saveApplicationDeadlines(ownerId, saved.id, [{ id: newApplicationRowId(), kind: 'application', label: 'Application', date: quickDeadline, time: '23:59', originalTimezone: defaultTimeZoneForCountry(form.country) || 'UTC' }]))
      createWritesRef.current = Promise.allSettled(requests).then((results) => {
        const failure = results.find((result) => result.status === 'rejected')
        if (failure) setActionError(`Application created, but checklist or deadline could not be saved: ${failure.reason?.message || 'Please retry.'}`)
      })
      createdRef.current = true
      setAppId(saved.id)
      notifyDataChanged('applications')
    } catch (e) {
      setActionError(e.message || 'Could not create the application.')
    } finally {
      setBusy(false)
    }
  }

  const handleClose = async () => {
    // Clicking any button blurs the focused input first, so list rows already
    // committed; only the debounced top-level form still needs flushing.
    if (appId) await flush()
    onClose?.()
  }

  /* ---- checklist generation ---- */
  const generate = () => {
    const ctx = {
      degreeLevel: form.degreeLevel, platform: form.platform, country: form.country,
      universityName: form.university, financialAid: quickAid,
    }
    const generated = generateRequirements(ctx)
    const existing = new Map(requirements.map((r) => [r.reqKey, r]))
    const merged = generated.map((g, index) => {
      const old = existing.get(g.req_key)
      return {
        id: old?.id || newApplicationRowId(),
        reqKey: g.req_key,
        label: old?.label || g.label,
        status: old?.status || g.status,
        meta: { ...g.meta, ...(old?.meta || {}), generated: true },
        sortOrder: index,
      }
    })
    const custom = requirements.filter((r) => !r.meta?.generated).map((r, i) => ({
      ...r, sortOrder: merged.length + i,
    }))
    const next = [...merged, ...custom]
    const nextKeys = new Set(next.map((row) => row.reqKey))
    const removedKeys = requirements.filter((row) => row.meta?.generated && !nextKeys.has(row.reqKey)).map((row) => row.reqKey)
    setRequirements(next)
    persist('requirements', next, { removedKeys, generate: true })
  }

  const syncEssayStatuses = () => {
    const byId = new Map(essayOptions.map((e) => [e.id, e]))
    const next = requirements.map((r) => {
      const essay = byId.get(r.meta?.essayId)
      return essay ? { ...r, status: essayStatusToRequirementStatus(essay.status) } : r
    })
    setRequirements(next)
    next.forEach((row, index) => { if (row.status !== requirements[index].status) changeRequirementStatus(index, row.status) })
  }

  /* ------------------------------------------------------------------ */
  /* Tab renderers                                                       */
  /* ------------------------------------------------------------------ */

  const renderQuickCreate = () => (
    <Card title="Start an application">
      <div className="mps-grid">
        <Field label="University" required>{({ id }) => <><input id={id} list="am-uni-list" value={form.university} onChange={(e) => handleUniversityChange(e.target.value)} placeholder="Start typing a university name" /><datalist id="am-uni-list">{matches.map((u) => <option key={u.id} value={u.name}>{u.country}</option>)}</datalist></>}</Field>
        <div><ValidatedSelect label="Country" required value={form.country} onChange={(v) => { setCountryError(''); setField('country', v || '') }} options={COUNTRIES} />{countryError && <p className="am-error" role="alert">{countryError}</p>}</div>
        <ValidatedSelect label="Round" value={form.round} onChange={handleRound} options={ROUNDS} />
        <DatePicker mode="day" label="Main deadline (optional)" value={quickDeadline} onChange={setQuickDeadline} />
        <ValidatedSelect label="Platform" value={form.platform} onChange={(v) => { setPlatformEdited(true); setField('platform', v || '') }} options={PLATFORMS} />
        <ValidatedSelect label="Degree level" value={form.degreeLevel} onChange={(v) => setField('degreeLevel', v || '')} options={DEGREE_LEVELS} />
      </div>
      <Check label="I am applying for financial aid" checked={quickAid} onChange={setQuickAid} />
    </Card>
  )

  const renderBasics = () => (
    <div className="am-stack">
      <Card title="University & programme">
        <div className="mps-grid">
          <Field label="University" required>
            {({ id }) => (
              <>
                <input id={id} list="am-uni-list" value={form.university} required
                  placeholder="Start typing a university name"
                  onChange={(e) => handleUniversityChange(e.target.value)} />
                <datalist id="am-uni-list">
                  {matches.map((u) => (
                    <option key={u.id} value={u.name}>{u.country}{u.city ? ` · ${u.city}` : ''}</option>
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <ValidatedSelect label="Country" value={form.country}
            onChange={(v) => setField('country', v || '')} options={COUNTRIES} />
          <ValidatedInput label="Programme" value={form.program} onChange={(v) => setField('program', v)} placeholder="e.g. MSc Computer Science" />
          <ValidatedInput label="Major" value={form.major} onChange={(v) => setField('major', v)} placeholder="e.g. Computer Science" />
          <ValidatedInput label="Campus" value={form.campus} onChange={(v) => setField('campus', v)} placeholder="e.g. Main campus, Satellite" />
          <ValidatedSelect label="Degree level" value={form.degreeLevel}
            onChange={(v) => setField('degreeLevel', v || '')} options={DEGREE_LEVELS}
            hint="Drives the generated requirements checklist." />
        </div>
      </Card>

      <Card title="Term & round">
        <div className="mps-grid">
          <ValidatedSelect label="Term season" value={form.termSeason}
            onChange={(v) => setField('termSeason', v || '')} options={SEASON_OPTIONS} />
          <ValidatedInput label="Term year" value={form.termYear} onChange={(v) => setField('termYear', v)}
            validate={yearError} placeholder="2027" inputMode="numeric" />
          <ValidatedSelect label="Application platform" value={form.platform}
            onChange={(v) => setField('platform', v || '')} options={PLATFORMS} />
          <ValidatedSelect label="Round / deadline type" value={form.round}
            onChange={handleRound} options={ROUNDS} />
          <div className="am-check-stack">
            <Check label="Deferred entry" checked={form.deferredEntry} onChange={(v) => setField('deferredEntry', v)} />
            <Check label="Binding commitment" checked={form.isBinding} onChange={(v) => setField('isBinding', v)}
              hint="Early Decision is binding — you must attend if admitted." />
          </div>
        </div>
        {['ed1', 'ed2'].includes(form.round) && (
          <div className="mps-warning">⚠️ Early Decision is binding: withdraw all other applications if admitted.</div>
        )}
        {form.round === 'uk_oct15' && (
          <div className="mps-warning">🇬🇧 15 October deadline applies to Oxford, Cambridge, medicine, dentistry and veterinary courses.</div>
        )}
      </Card>

      <Card title="Tracking">
        <div className="mps-grid">
          <ValidatedSelect label="Status" value={form.status} onChange={(v) => setField('status', v || 'Not Started')} options={STATUS_OPTIONS} />
          <ValidatedSelect label="Decision" value={form.decision} onChange={(v) => setField('decision', v || 'Pending')} options={DECISION_OPTIONS} />
          <ValidatedSelect label="Recommendation" value={form.recommendation} onChange={(v) => setField('recommendation', v || 'Pending')} options={RECOMMENDATION_OPTIONS} />
          <ValidatedSelect label="Visibility" value={form.visibility} onChange={(v) => setField('visibility', v || 'private')}
            options={[{ key: 'private', label: 'Private' }, { key: 'public', label: 'Public (admin approval)' }]} />
        </div>
        <Area label="Notes" value={form.notes} onChange={(v) => setField('notes', v)} rows={3} counter
          placeholder="Internal notes about this application" />
      </Card>
    </div>
  )

  const renderPortal = () => (
    <div className="am-stack">
      <Card title="Portal access" sub="Only the URL, login email and applicant ID are stored.">
        <div className="mps-grid">
          <ValidatedInput label="Portal URL" value={form.portalUrl} onChange={(v) => setField('portalUrl', v)}
            validate={urlError} placeholder="https://apply.university.edu" />
          <ValidatedInput label="Login email" value={form.portalEmail} onChange={(v) => setField('portalEmail', v)}
            validate={emailError} placeholder="you@example.com" />
          <ValidatedInput label="Applicant ID / reference" value={form.applicantId}
            onChange={(v) => setField('applicantId', v)} placeholder="e.g. 2027-123456" />
          <div className="am-check-stack">
            <Check label="Portal activated" checked={form.portalActivated} onChange={(v) => setField('portalActivated', v)} />
          </div>
        </div>
        <div className="mps-warning">🔒 Passwords are NEVER stored in AppTrack. Keep them in your own password manager.</div>
      </Card>

      <Card title="Application fee" sub="Fee waivers and payment dates.">
        <div className="mps-grid">
          <ValidatedInput label="Fee amount" type="number" value={form.feeAmount}
            onChange={(v) => setField('feeAmount', v)} validate={moneyError} placeholder="75" inputMode="decimal" />
          <ValidatedSelect label="Currency" value={form.feeCurrency}
            onChange={(v) => setField('feeCurrency', v || '')} options={CURRENCY_OPTIONS} />
          <DatePicker mode="day" label="Fee paid on" value={form.feePaidOn}
            onChange={(v) => setField('feePaidOn', v)} />
          <div className="am-check-stack">
            <Check label="Fee waiver requested" checked={form.feeWaiverRequested} onChange={(v) => setField('feeWaiverRequested', v)} />
            <Check label="Fee waiver granted" checked={form.feeWaiverGranted} onChange={(v) => setField('feeWaiverGranted', v)} />
          </div>
        </div>
      </Card>
    </div>
  )

  const renderFit = () => (
    <div className="am-stack">
      <Card title="Fit assessment" sub="Reach / target / likely, with the reasoning behind it.">
        <div className="mps-grid">
          <ValidatedSelect label="Fit" value={form.fit} onChange={(v) => setField('fit', v || '')} options={FIT_OPTIONS} />
          <ValidatedInput label="Published acceptance rate (%)" type="number" value={form.acceptanceRate}
            onChange={(v) => setField('acceptanceRate', v)} validate={rateError} placeholder="12" inputMode="decimal" />
        </div>
        <Area label="Why this fit?" value={form.fitReason} onChange={(v) => setField('fitReason', v)} counter
          placeholder="Grades, test scores, cohort profile, admit rate for internationals…" />
      </Card>
      <Card title="Why this university?" sub="Structured research notes — useful for essays and interviews.">
        <div className="mps-grid">
          <Area label="Courses" value={form.whyCourses} onChange={(v) => setField('whyCourses', v)} counter />
          <Area label="Professors / faculty" value={form.whyProfessors} onChange={(v) => setField('whyProfessors', v)} counter />
          <Area label="Programmes / labs" value={form.whyPrograms} onChange={(v) => setField('whyPrograms', v)} counter />
          <Area label="Useful links" value={form.whyLinks} onChange={(v) => setField('whyLinks', v)} counter
            placeholder="One URL per line" />
        </div>
      </Card>
    </div>
  )

  const renderPrograms = () => (
    <Card title="Ranked programme choices" sub={choiceRule.rule}
      actions={<span className="am-count">{choices.length}/{choiceRule.limit}</span>}>
      {choices.length === 0 && <p className="mps-empty">No programme choices yet. Rank them in the exact order the portal expects.</p>}
      <SortableList items={choices} onReorder={(next) => { setChoices(next); persist('choices', next) }}
        renderItem={(item, i) => (
          <div className={`am-row-grid am-row-grid--choice ${fadingRows.includes(`choices:${item.id}`) ? 'am-row--fading' : ''}`}>
            <input aria-label="Programme name" value={item.programName} placeholder="Programme name *"
              onChange={(e) => editRow('choices', i, { programName: e.target.value })}
              onBlur={() => persist('choices', choices)} />
            <input aria-label="Programme code" value={item.programCode} placeholder="Code"
              onChange={(e) => editRow('choices', i, { programCode: e.target.value })}
              onBlur={() => persist('choices', choices)} />
            <input aria-label="Major" value={item.major} placeholder="Major"
              onChange={(e) => editRow('choices', i, { major: e.target.value })}
              onBlur={() => persist('choices', choices)} />
            <input aria-label="Minor" value={item.minor} placeholder="Minor"
              onChange={(e) => editRow('choices', i, { minor: e.target.value })}
              onBlur={() => persist('choices', choices)} />
            <button type="button" className="mps-icon-btn mps-icon-btn--danger" aria-label="Delete choice"
              onClick={() => removeRow('choices', i, item.programName)}>🗑</button>
          </div>
        )} />
      <div className="am-list-foot">
        <button type="button" className="mps-add-btn" disabled={choices.length >= choiceRule.limit}
          onClick={() => addRow('choices', { id: newApplicationRowId(), programName: '', programCode: '', major: '', minor: '' })}>
          ＋ Add programme
        </button>
        <ListFooter state={listState.choices} onSave={() => persist('choices', choices)} />
      </div>
    </Card>
  )

  const renderDeadlines = () => (
    <Card title="Deadlines in the ORIGINAL time zone"
      sub="Enter the date/time printed by the university. AppTrack shows both the original and your local time."
      actions={<span className="am-count">{deadlines.length}</span>}>
      <div className="mps-warning">🇭🇰 HK 12:00 → 🇦🇿 Baku 08:00 · 🇺🇸 New York 23:59 → 🇦🇿 Baku 08:59 <b>the next day</b>. Never convert deadlines by hand.</div>
      {deadlines.length === 0 && <p className="mps-empty">No deadlines yet — add the application, supplements, documents and aid dates.</p>}
      <div className="am-stack am-stack--tight">
        {deadlines.map((row, i) => (
          <div key={row.id} className={`am-row-card ${fadingRows.includes(`deadlines:${row.id}`) ? 'am-row--fading' : ''}`}>
            <div className="am-row-grid am-row-grid--deadline">
              <select aria-label="Deadline kind" value={row.kind}
                onChange={(e) => editRow('deadlines', i, { kind: e.target.value }, true)}>
                {DEADLINE_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
              </select>
              <input aria-label="Label" value={row.label} placeholder="Label (optional)"
                onChange={(e) => editRow('deadlines', i, { label: e.target.value })}
                onBlur={() => persist('deadlines', deadlines)} />
              <DatePicker mode="day" label="Original date" value={row.date}
                onChange={(v) => editRow('deadlines', i, { date: v }, true)} />
              <input type="time" aria-label="Original time" value={row.time}
                onChange={(e) => editRow('deadlines', i, { time: e.target.value })}
                onBlur={() => persist('deadlines', deadlines)} />
              <input list="am-tz-list" aria-label="Original time zone" value={row.originalTimezone}
                onChange={(e) => editRow('deadlines', i, { originalTimezone: e.target.value })}
                onBlur={() => persist('deadlines', deadlines)} />
              <button type="button" className="mps-icon-btn mps-icon-btn--danger" aria-label="Delete deadline"
                onClick={() => removeRow('deadlines', i, row.label || labelOf(DEADLINE_KINDS, row.kind))}>🗑</button>
            </div>
            <DeadlineSummary row={row} studentTz={studentTz} />
          </div>
        ))}
      </div>
      <div className="am-list-foot">
        <button type="button" className="mps-add-btn" onClick={() => addRow('deadlines', {
          id: newApplicationRowId(), kind: 'application', label: '', date: '', time: '23:59',
          originalTimezone: defaultTimeZoneForCountry(form.country),
        })}>＋ Add deadline</button>
        <ListFooter state={listState.deadlines} onSave={() => persist('deadlines', deadlines)} />
      </div>
    </Card>
  )

  const renderChecklist = () => {
    const linkedEssayOptions = essayLinks.map((l) => ({
      key: l.essayId,
      label: essayOptions.find((e) => e.id === l.essayId)?.title || 'Linked essay',
    }))
    return (
      <div className="am-stack">
        <Card title="Requirements checklist"

          actions={<span className="am-count">{progress}% complete</span>}>
          <div className="new-progress-bar"><div className="new-progress-bar__fill new-progress-bar__fill--sky" style={{ width: `${progress}%` }} /></div>
          <div className="am-list-foot">
            <button type="button" className="mps-btn mps-btn--ghost"
              onClick={() => setConfirm({
                title: 'Regenerate the checklist?',
                message: 'Generated items are refreshed from the current level, platform and country. Your statuses and custom items are kept.',
                onConfirm: generate,
              })}>♻️ {requirements.length ? 'Regenerate' : 'Generate'} checklist</button>
            <button type="button" hidden onClick={syncEssayStatuses}>Sync essay statuses</button>
            <button type="button" className="mps-add-btn" onClick={() => setAddingRequirement(true)}>＋ Add item</button>
            <ListFooter state={listState.requirements} onSave={() => persist('requirements', requirements)} />
          </div>
          {addingRequirement && <div className="am-add-requirement">
            <input aria-label="New checklist item" value={newRequirementLabel} onChange={(event) => setNewRequirementLabel(event.target.value)} placeholder="Item name" />
            <div className="am-suggestions">{ITEM_SUGGESTIONS.map((suggestion) => <button type="button" key={suggestion} onClick={() => setNewRequirementLabel(suggestion === 'Other' ? '' : suggestion)}>{suggestion}</button>)}</div>
            <button type="button" disabled={!newRequirementLabel.trim()} onClick={() => {
              addRow('requirements', { id: newApplicationRowId(), reqKey: `custom_${newApplicationRowId().slice(0, 8)}`, label: newRequirementLabel.trim(), status: 'not_started', meta: { generated: false, group: 'Other' }, sortOrder: requirements.length })
              setNewRequirementLabel(''); setAddingRequirement(false)
            }}>Add item</button>
            <button type="button" onClick={() => setAddingRequirement(false)}>Cancel</button>
          </div>}
          <div className="am-check-filters" role="group" aria-label="Checklist filters">{[['all', 'All'], ['todo', 'To do'], ['done', 'Done']].map(([key, text]) => <button type="button" key={key} aria-pressed={checkFilter === key} onClick={() => setCheckFilter(key)}>{text}</button>)}<button type="button" aria-pressed={hideOptional} onClick={() => setHideOptional((v) => !v)}>Hide optional</button></div>
          {requirements.length === 0 && <p className="mps-empty">No checklist yet. Click “Generate checklist” to start.</p>}
          <div className="am-stack am-stack--tight">
            {CHECKLIST_GROUPS.map((group) => <section key={group} hidden={!requirements.some((row) => requirementGroup(row) === group && !(hideOptional && row.meta?.optional) && (checkFilter === 'all' || (checkFilter === 'done') === ['done', 'submitted', 'waived'].includes(row.status)))}>
              <h4>{group}</h4>
              {requirements.map((r, i) => (
              requirementGroup(r) === group && <div hidden={requirementGroup(r) !== group || (hideOptional && r.meta?.optional) || (checkFilter !== 'all' && (checkFilter === 'done') !== ['done', 'submitted', 'waived'].includes(r.status))} key={r.id} className={`am-row-card ${fadingRows.includes(`requirements:${r.id}`) ? 'am-row--fading' : ''}`}>
                <div className="am-row-grid am-row-grid--req">
                  <input aria-label="Requirement label" value={r.label}
                    onChange={(e) => editRow('requirements', i, { label: e.target.value })}
                    onBlur={() => persist('requirements', requirements, { key: r.reqKey, patch: { label: r.label } })} />
                  <RequirementStatus label={`${r.label} status`} value={r.status} disabled={listState.requirements?.saving}
                    onChange={(value) => changeRequirementStatus(i, value)} />
                  <button type="button" className="mps-icon-btn mps-icon-btn--danger" aria-label="Delete requirement"
                    onClick={() => removeRow('requirements', i, r.label)}>🗑</button>
                </div>
                <ProofBlock section="application" itemId={appId} userId={ownerId} label={r.reqKey} title="Files" allowVisibility />
                <div className="am-req-meta">
                  {r.meta?.note && <span>{r.meta.note}</span>}{r.meta?.optional && <span className="am-tag">Optional</span>}
                  {r.meta?.essayType && <label hidden>Essay<select value={r.meta?.essayId || ''} onChange={(event) => editRow('requirements', i, { meta: { ...r.meta, essayId: event.target.value || null } }, true)}><option value="">Not linked</option>{linkedEssayOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select></label>}
                  {!r.meta?.generated && <span className="am-tag">Custom</span>}
                </div>
              </div>
              ))}
            </section>)}
          </div>
        </Card>

        <div hidden><Card title="Linked essays"
          actions={<span className="am-count">{essayLinks.length}</span>}>
          {essayLinks.length === 0 && <p className="mps-empty">No essays linked. Link an essay to mark its checklist item complete.</p>}
          <div className="am-stack am-stack--tight">
            {essayLinks.map((l, i) => {
              const essay = essayOptions.find((e) => e.id === l.essayId)
              return (
                <div key={l.id} className={`am-row-card ${fadingRows.includes(`links:${l.id}`) ? 'am-row--fading' : ''}`}>
                  <div className="am-row-grid am-row-grid--essay">
                    <select aria-label="Essay" value={l.essayId}
                      onChange={(e) => editRow('links', i, { essayId: e.target.value }, true)}>
                      {essayOptions.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
                    </select>
                    <span className={`am-status am-status--${essay?.status || 'draft'}`}>{essay?.status || 'unknown'}</span>
                    <button type="button" className="mps-icon-btn mps-icon-btn--danger" aria-label="Unlink essay"
                      onClick={() => removeRow('links', i, essay?.title)}>🗑</button>
                  </div>
                  <input aria-label="AI rules note" value={l.aiRulesNote}
                    placeholder="AI-assistance policy for this university (e.g. no generative AI for supplements)"
                    onChange={(e) => editRow('links', i, { aiRulesNote: e.target.value })}
                    onBlur={() => persist('links', essayLinks)} />
                </div>
              )
            })}
          </div>
          <div className="am-list-foot">
            <select aria-label="Essay to link" className="am-link-select" value=""
              onChange={(e) => { if (e.target.value) addRow('links', { id: newApplicationRowId(), essayId: e.target.value, aiRulesNote: '' }) }}>
              <option value="">＋ Link an essay…</option>
              {essayOptions.filter((e) => !essayLinks.some((l) => l.essayId === e.id))
                .map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
            </select>
            <ListFooter state={listState.links} onSave={() => persist('links', essayLinks)} />
          </div>
          {essayOptions.length === 0 && <p className="am-hint">Create essays in the Essays tab first; they will appear here automatically.</p>}
        </Card></div>
      </div>
    )
  }

  const renderInterviews = () => (
    <Card title="Interviews" sub="Repeatable, timezone-aware. Prep notes and thank-you tracking included."
      actions={<span className="am-count">{interviews.length}</span>}>
      {interviews.length === 0 && <p className="mps-empty">No interviews scheduled.</p>}
      <div className="am-stack am-stack--tight">
        {interviews.map((row, i) => (
          <div key={row.id} className={`am-row-card ${fadingRows.includes(`interviews:${row.id}`) ? 'am-row--fading' : ''}`}>
            <div className="am-row-grid am-row-grid--deadline">
              <DatePicker mode="day" label="Interview date" value={row.date}
                onChange={(v) => editRow('interviews', i, { date: v }, true)} />
              <input type="time" aria-label="Interview time" value={row.time}
                onChange={(e) => editRow('interviews', i, { time: e.target.value })}
                onBlur={() => persist('interviews', interviews)} />
              <input list="am-tz-list" aria-label="Original time zone" value={row.originalTimezone}
                onChange={(e) => editRow('interviews', i, { originalTimezone: e.target.value })}
                onBlur={() => persist('interviews', interviews)} />
              <select aria-label="Interview type" value={row.interviewType}
                onChange={(e) => editRow('interviews', i, { interviewType: e.target.value }, true)}>
                <option value="">Type…</option>
                {INTERVIEW_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
              <input aria-label="Interviewer" value={row.interviewer} placeholder="Interviewer"
                onChange={(e) => editRow('interviews', i, { interviewer: e.target.value })}
                onBlur={() => persist('interviews', interviews)} />
              <button type="button" className="mps-icon-btn mps-icon-btn--danger" aria-label="Delete interview"
                onClick={() => removeRow('interviews', i, row.interviewer || 'Interview')}>🗑</button>
            </div>
            {row.date && row.time && <DeadlineSummary row={{ date: row.date, time: row.time, originalTimezone: row.originalTimezone }} studentTz={studentTz} />}
            <div className="mps-grid">
              <Area label="Prep notes" value={row.prepNotes} rows={2} counter
                onChange={(v) => { editRow('interviews', i, { prepNotes: v }) }} onBlur={() => persist('interviews', interviews)} />
              <DatePicker mode="day" label="Thank-you sent on" value={row.thankYouSentOn}
                onChange={(v) => editRow('interviews', i, { thankYouSentOn: v }, true)} />
            </div>
          </div>
        ))}
      </div>
      <div className="am-list-foot">
        <button type="button" className="mps-add-btn" onClick={() => addRow('interviews', {
          id: newApplicationRowId(), date: '', time: '10:00',
          originalTimezone: defaultTimeZoneForCountry(form.country),
          interviewType: '', interviewer: '', prepNotes: '', thankYouSentOn: '',
        })}>＋ Add interview</button>
        <ListFooter state={listState.interviews} onSave={() => persist('interviews', interviews)} />
      </div>
    </Card>
  )

  const renderDecision = () => {
    const replyRow = { date: form.replyDeadlineDate, time: form.replyDeadlineTime, originalTimezone: form.replyDeadlineTz || 'UTC' }
    return (
      <div className="am-stack">
        <Card title="Decision" sub="Offer conditions, reply deadline and commitment.">
          <div className="mps-grid">
            <ValidatedSelect label="Decision" value={form.decision} onChange={(v) => setField('decision', v || 'Pending')} options={DECISION_OPTIONS} />
            <DatePicker mode="day" label="Decision received on" value={form.decisionAtDate}
              onChange={(v) => setField('decisionAtDate', v)} />
            <DatePicker mode="day" label="Committed on" value={form.committedAtDate}
              onChange={(v) => setField('committedAtDate', v)} />
            <ValidatedSelect label="Aid policy" value={form.aidPolicy}
              onChange={(v) => setField('aidPolicy', v || '')} options={AID_POLICIES} />
          </div>
          <Area label="Conditions" value={form.decisionConditions} counter
            onChange={(v) => setField('decisionConditions', v)}
            placeholder="e.g. IELTS 7.0 overall, A*AA, final transcript by 31 July" />
          <div className="mps-grid">
            <DatePicker mode="day" label="Reply deadline (original date)"
              value={form.replyDeadlineDate} onChange={(v) => setField('replyDeadlineDate', v)} />
            <ValidatedInput label="Reply deadline (original time)" type="time"
              value={form.replyDeadlineTime} onChange={(v) => setField('replyDeadlineTime', v)} />
            <ZoneField label="Reply deadline time zone" value={form.replyDeadlineTz}
              onChange={(v) => setField('replyDeadlineTz', v)} />
          </div>
          {form.replyDeadlineDate && form.replyDeadlineTime && <DeadlineSummary row={replyRow} studentTz={studentTz} />}
        </Card>

        <Card title="Aid result" sub="Scholarship / aid awarded and the real net cost.">
          <div className="mps-grid">
            <ValidatedInput label="Scholarship / award name" value={form.aidScholarshipName}
              onChange={(v) => setField('aidScholarshipName', v)} />
            <ValidatedInput label="Amount" type="number" value={form.aidAmount}
              onChange={(v) => setField('aidAmount', v)} validate={moneyError} inputMode="decimal" />
            <ValidatedSelect label="Currency" value={form.aidCurrency}
              onChange={(v) => setField('aidCurrency', v || '')} options={CURRENCY_OPTIONS} />
            <ValidatedSelect label="Period" value={form.aidPeriod}
              onChange={(v) => setField('aidPeriod', v || '')} options={AID_PERIODS} />
            <ValidatedInput label="Net cost per year" type="number" value={form.netCostPerYear}
              onChange={(v) => setField('netCostPerYear', v)} validate={moneyError} inputMode="decimal" />
          </div>
          <Area label="Renewal conditions" value={form.aidRenewalConditions} counter
            onChange={(v) => setField('aidRenewalConditions', v)}
            placeholder="e.g. GPA 3.3+, 30 credits per year, annual application" />
        </Card>
      </div>
    )
  }

  const renderTabFor = (currentTab) => {
    switch (currentTab) {
      case 'portal': return renderPortal()
      case 'fit': return renderFit()
      case 'programs': return renderPrograms()
      case 'deadlines': return <div className="am-stack">{renderDeadlines()}{renderInterviews()}</div>
      case 'checklist': return renderChecklist()
      case 'interviews': return renderInterviews()
      case 'decision': return renderDecision()
      default: return <div className="am-stack">{renderBasics()}{renderPortal()}{renderFit()}{renderPrograms()}</div>
    }
  }

  const renderTab = () => appId ? renderTabFor(tab) : renderQuickCreate()
  if (appId) visitedTabs.current.add(tab)
  if (!open) return null

  return (
    <div className="am-backdrop" onClick={handleClose} role="presentation">
      <div className="am-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Application details">
        <div className="am-head">
          <div className="am-head__text">
            <p className="modal__eyebrow">University applications</p>
            <h3>{appId ? (form.university || 'Application details') : 'New application'}</h3>
            {appId && <div className="am-head__meta">
              {form.country && <span className="am-count">{form.country}</span>}
              {form.round && <span className="am-count">{labelOf(ROUNDS, form.round)}</span>}
              {form.isBinding && <span className="am-count">Binding</span>}
              {(() => { const next = [...deadlines].filter((d) => d.date).sort((a, b) => a.date.localeCompare(b.date))[0]; if (!next) return null; const days = Math.ceil((new Date(`${next.date}T00:00:00`) - new Date(new Date().toDateString())) / 86400000); return <span className={`am-count ${days <= 3 && days >= 0 ? 'am-count--urgent' : days < 0 ? 'am-count--past' : ''}`}>{next.label || 'Deadline'} · {next.date} · {days < 0 ? 'Past' : `in ${days} days`}</span> })()}
              <select aria-label="Application status" value={form.status} onChange={(e) => setField('status', e.target.value)}>{STATUS_OPTIONS.map((v) => <option key={v}>{v}</option>)}</select>
              <span className="am-ring" aria-label="Checklist progress">{requirements.filter((r) => ['done', 'submitted', 'waived'].includes(r.status)).length}/{requirements.length}</span>
            </div>}
          </div>
          <div className="am-head__actions">
            {appId && <SaveStatus saving={saving || Object.values(listState).some((s) => s.saving)} savedAt={savedAt} error={autosaveError || Object.values(listState).find((s) => s.error)?.error} />}
            {autosaveError && <button type="button" onClick={flush}>Retry</button>}
            <button type="button" className="drawer-close" aria-label="Close" onClick={handleClose}>×</button>
          </div>
        </div>

        {appId && (
          <div className="am-tabs" role="tablist">
            {TABS.map((t) => (
              <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
                className={`am-tab ${tab === t.key ? 'am-tab--active' : ''}`}
                onClick={() => setTab(t.key)}>{t.label}</button>
            ))}
          </div>
        )}

        <div className="am-body">
          <datalist id="am-tz-list">
            {COMMON_TIME_ZONES.map((z) => <option key={z.key} value={z.key}>{z.label}</option>)}
          </datalist>
          {!loaded && <div className="am-skeleton" role="status" aria-label="Loading application"><span /><span /><span /></div>}
          {loadError && <p className="mps-error">{loadError}</p>}
          {actionError && <p className="mps-error">{actionError}</p>}
          {loaded && (!appId ? renderTab() : TABS.map((item) => <div key={item.key} hidden={tab !== item.key} className="am-tab-panel">{tab === item.key || visitedTabs.current.has(item.key) ? renderTabFor(item.key) : null}</div>))}
        </div>

        <div className="am-foot">
          <div className="am-foot__actions">
            <button type="button" className="mps-btn mps-btn--ghost" onClick={handleClose}>
              {appId ? 'Done' : 'Cancel'}
            </button>
            {!appId && (
              <button type="button" className="mps-btn" disabled={busy} onClick={handleCreate}>
                {busy ? 'Creating…' : 'Create application'}
              </button>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog open={Boolean(confirm)} title={confirm?.title}
        message={confirm?.message} onCancel={() => setConfirm(null)}
        onConfirm={() => { const fn = confirm?.onConfirm; setConfirm(null); fn?.() }} />
    </div>
  )
}

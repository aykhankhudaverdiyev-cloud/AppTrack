// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
const db = vi.hoisted(() => ({ rows: new Map(), calls: [] }))
vi.mock('../src/lib/supabase', () => ({ supabase: { from(table) {
  const query = {
    filters: {}, removed: [],
    eq(key, value) { this.filters[key] = value; return this },
    in(_key, values) { this.removed = values; return this },
    delete() { this.isDelete = true; return this },
    select() { const deleted = this.removed.map((key) => { const existed = db.rows.delete(key); return existed ? { id: key } : null }).filter(Boolean); db.calls.push({ operation: 'delete', keys: [...this.removed] }); return Promise.resolve({ data: deleted, error: null }) },
    upsert(values, options) {
      const rows = Array.isArray(values) ? values : [values]
      db.calls.push({ operation: 'upsert', rows, options })
      for (const row of rows) {
        const existing = db.rows.get(row.req_key)
        if (!existing || !options?.ignoreDuplicates) db.rows.set(row.req_key, { ...existing, ...row })
      }
      return Promise.resolve({ error: null })
    },
  }
  if (table !== 'application_requirements') throw new Error(`Unexpected table: ${table}`)
  return query
} } }))
import { supabase } from '../src/lib/supabase'
import { deleteApplicationRequirements, saveApplicationRequirements } from '../src/Services/ProfileServiceV2'
it('preserves a newly saved status when another row is deleted using a stale list', async () => {
  db.rows.clear(); db.calls.length = 0
  db.rows.set('transcript', { req_key: 'transcript', status: 'not_started' })
  db.rows.set('essay', { req_key: 'essay', status: 'not_started' })
  const stale = [{ reqKey: 'transcript', label: 'Transcript', status: 'not_started' }]
  await supabase.from('application_requirements').upsert({ user_id: 'student', application_id: 'app', req_key: 'transcript', status: 'submitted' }, { onConflict: 'application_id,req_key' })
  await deleteApplicationRequirements('student', 'app', ['essay'])
  expect(db.calls[1]).toEqual({ operation: 'delete', keys: ['essay'] })
  expect(db.rows.get('transcript').status).toBe('submitted')
  await saveApplicationRequirements('student', 'app', stale)
  expect(db.rows.get('transcript').status).toBe('submitted')
  expect(db.calls[2].rows[0]).not.toHaveProperty('status')
})

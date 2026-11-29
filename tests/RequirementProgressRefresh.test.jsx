// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
const db = vi.hoisted(() => ({ updates: [] }))
vi.mock('../src/lib/supabase', () => ({ supabase: { from(table) {
 const query = { select() { return this }, update(patch) { db.updates.push({ table, patch }); return this }, eq() { return this }, then(resolve) { resolve({ data: table === 'application_requirements' ? [{ status: 'done' }, { status: 'not_started' }] : null, error: null }) } }
 return query
} } }))
import { refreshRequirementProgress } from '../src/Services/ProfileServiceV2'
it('computes cached progress from freshly read statuses with one application update', async () => {
 expect(await refreshRequirementProgress('student', 'app')).toBe(50)
 expect(db.updates).toHaveLength(1)
 expect(db.updates[0]).toMatchObject({ table: 'applications', patch: { progress_percent: 50 } })
})

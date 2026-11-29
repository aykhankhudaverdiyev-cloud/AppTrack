// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
const db = vi.hoisted(() => ({ data: [], tables: [] }))
vi.mock('../src/lib/supabase', () => ({ supabase: { from(table) {
  db.tables.push(table)
  const q = { delete() { return q }, eq() { return q }, select() { return Promise.resolve({ data: db.data, error: null }) } }
  return q
} } }))
vi.mock('../src/lib/storage', () => ({ normalizeDocuments: vi.fn(), uploadStorageFile: vi.fn(), removeStorageFile: vi.fn(), createSignedFileUrl: vi.fn() }))
import { deleteApplication, deleteLicense } from '../src/store/studentsStore'
import { deleteEntry } from '../src/Services/educationApi'
import { deleteActivity } from '../src/Services/activitiesApi'
import { deleteProject } from '../src/Services/projectsApi'
import { deleteHonor } from '../src/Services/honorsApi'
import { deleteTest } from '../src/Services/testsApi'
import { unlinkDocument } from '../src/Services/documentsApi'
beforeEach(() => { db.data = []; db.tables = [] })
it.each([
 ['application', () => deleteApplication('user', 'id')],
 ['license', () => deleteLicense('user', 'id')],
 ['education', () => deleteEntry('user', 'id')],
 ['activity', () => deleteActivity('user', 'id')],
 ['project', () => deleteProject('user', 'id')],
 ['honor', () => deleteHonor('user', 'id')],
 ['test', () => deleteTest('user', 'id')],
 ['application file link', () => unlinkDocument('application', 'app', 'doc', 'transcript')],
 ['item file link', () => unlinkDocument('education', 'item', 'doc')],
])('%s reports an RLS zero-row delete', async (_, run) => {
 await expect(run()).rejects.toThrow('Could not delete. Please try again.')
 db.data = [{ id: 'id' }]
 await expect(run()).resolves.not.toThrow()
})

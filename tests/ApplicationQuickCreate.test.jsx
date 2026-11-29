// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import ApplicationModal from '../src/components/ApplicationModal'
const db = vi.hoisted(() => ({ country: null, writes: [], requirements: [], deadlines: [] }))
vi.mock('../src/lib/supabase', () => ({ supabase: { from() {
  let update
  const q = { select() { if (update) { db.writes.push(update); db.country = update.country; return Promise.resolve({ data: [update], error: null }) } return q },
    eq() { return q }, is() { return q }, update(v) { update = v; return q },
    single() { return Promise.resolve({ data: { id: 'app', student_id: 'student', university: 'Example University', country: db.country }, error: null }) } }
  return q
} } }))
vi.mock('../src/Services/ProfileServiceV2', () => ({
 searchUniversities: vi.fn(async () => [{ id: 'uni', name: 'Example University', country: 'US' }]),
 fetchApplicationWorkspace: vi.fn(async () => ({ choices: [], deadlines: db.deadlines, requirements: db.requirements, interviews: [], essayLinks: [], essayOptions: [] })),
 newApplicationRowId: () => crypto.randomUUID(),
 saveApplicationChoices: vi.fn(), saveApplicationInterviews: vi.fn(), saveApplicationEssayLinks: vi.fn(),
 saveApplicationRequirements: vi.fn(async (_u, _id, rows) => { db.requirements = rows.map((r) => ({ id: r.id, req_key: r.reqKey, label: r.label, status: r.status, meta: r.meta })); return { progress: 0 } }),
 saveApplicationDeadlines: vi.fn(async (_u, _id, rows) => { db.deadlines = rows; return { legacyDeadline: null } }),
}))
vi.mock('../src/components/section/ProofBlock', () => ({ default: () => <div>Add file</div> }))
vi.mock('../src/store/studentsStore', async (importOriginal) => { const actual = await importOriginal(); return { ...actual, saveApplication: vi.fn(async () => ({})), notifyDataChanged: vi.fn() } })
beforeEach(() => { db.country = null; db.writes = []; db.requirements = []; db.deadlines = []; localStorage.clear() })
afterEach(cleanup)
it('quick create generates a checklist and opens it with the country-driven platform', async () => {
 const save = vi.fn(async () => ({ id: 'app' }))
 render(<ApplicationModal open userId="student" onSave={save} financialAid />)
 const university = await screen.findByLabelText(/University/)
 await waitFor(() => expect(document.querySelector('#am-uni-list option')).toBeTruthy())
 fireEvent.change(university, { target: { value: 'Example University' } })
 expect(screen.getByLabelText(/Country/)).toHaveTextContent('United States')
 expect(screen.getByLabelText('Platform')).toHaveTextContent('Common App')
 fireEvent.click(screen.getByRole('button', { name: 'Create application' }))
 await waitFor(() => expect(screen.getByRole('tab', { name: 'Checklist' })).toHaveAttribute('aria-selected', 'true'))
 expect(save.mock.calls[0][0]).toMatchObject({ country: 'US', platform: 'common_app', degreeLevel: 'bachelor' })
 expect(db.requirements.length).toBeGreaterThan(0)
 expect(screen.getAllByText('Add file').length).toBe(db.requirements.length)
})
it('migrates the old local country only when the database country is empty', async () => {
 localStorage.setItem('apptrack.app_country.app', 'GB')
 render(<ApplicationModal open userId="student" application={{ id: 'app' }} />)
 await waitFor(() => expect(db.writes).toEqual([{ country: 'GB' }]))
 expect(await screen.findByLabelText('Country')).toHaveTextContent('United Kingdom')
 cleanup(); db.writes = []; db.country = 'US'
 render(<ApplicationModal open userId="student" application={{ id: 'app' }} />)
 expect(await screen.findByLabelText('Country')).toHaveTextContent('United States')
 expect(db.writes).toEqual([])
})
it('uses the profile degree and persists an optional main deadline during creation', async () => {
 const { saveApplicationDeadlines } = await import('../src/Services/ProfileServiceV2')
 const save = vi.fn(async () => ({ id: 'app' }))
 render(<ApplicationModal open userId="student" applyingLevel="bachelor_first_year" onSave={save} />)
 const university = await screen.findByLabelText(/University/)
 fireEvent.change(university, { target: { value: 'Another University' } })
 fireEvent.click(screen.getByRole('combobox', { name: 'Country' })); fireEvent.click(screen.getByRole('option', { name: 'United States' }))
 expect(screen.getByLabelText('Degree level')).toHaveTextContent("Bachelor's")
 const date = screen.getByLabelText('Main deadline (optional)')
 fireEvent.change(date, { target: { value: '2027-11-01' } })
 fireEvent.blur(date)
 fireEvent.click(screen.getByRole('button', { name: 'Create application' }))
 await waitFor(() => expect(saveApplicationDeadlines).toHaveBeenCalledWith('student', 'app', [expect.objectContaining({ date: '2027-11-01', time: '23:59', kind: 'application' })]))
})

it('requires a country before creation', async () => {
 const save = vi.fn()
 render(<ApplicationModal open userId="student" onSave={save} />)
 fireEvent.change(await screen.findByLabelText(/University/), { target: { value: 'University' } })
 fireEvent.click(screen.getByRole('button', { name: 'Create application' }))
 expect(screen.getByText('Pick a country')).toBeInTheDocument()
 expect(save).not.toHaveBeenCalled()
})
it('opens the checklist suggestions for a new application item', async () => {
 const save = vi.fn(async () => ({ id: 'app' }))
 render(<ApplicationModal open userId="student" onSave={save} />)
 const university = await screen.findByLabelText(/University/)
 fireEvent.change(university, { target: { value: 'Another University' } })
 fireEvent.click(screen.getByRole('combobox', { name: 'Country' })); fireEvent.click(screen.getByRole('option', { name: 'United States' }))
 fireEvent.click(screen.getByRole('button', { name: 'Create application' }))
 await waitFor(() => expect(screen.getByRole('tab', { name: 'Checklist' })).toHaveAttribute('aria-selected', 'true'))
 fireEvent.click(screen.getByRole('button', { name: /Add item/ }))
 fireEvent.click(screen.getByRole('button', { name: 'Scholarship essay' }))
 expect(screen.getByLabelText('New checklist item')).toHaveValue('Scholarship essay')
})

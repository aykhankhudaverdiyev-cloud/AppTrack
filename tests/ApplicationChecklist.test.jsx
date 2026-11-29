// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import ApplicationChecklist from '../src/components/ApplicationChecklist'
const db = vi.hoisted(() => ({ tables: [] }))
vi.mock('../src/lib/supabase', () => ({ supabase: { from(table) {
 db.tables.push(table)
 const q = { select() { return q }, eq() { return q }, order() { return Promise.resolve({ data: [{ id: 'one', req_key: 'transcript', label: 'Official transcript', status: 'done' }], error: null }) },
 then(resolve) { resolve({ data: [{ label: 'transcript' }, { label: 'transcript' }], error: null }) } }
 return q
} } }))
vi.mock('../src/components/section/ProofBlock', () => ({ default: ({ label }) => <span>Add file for {label}</span> }))
vi.mock('../src/Services/documentsApi', () => ({ openDocument: vi.fn(), formatSize: vi.fn(), documentUsage: vi.fn(), deleteDocumentEverywhere: vi.fn() }))
vi.mock('../src/Services/ProfileServiceV2', () => ({ refreshRequirementProgress: vi.fn() }))
it('shows the real checklist row and file count rather than fixed categories', async () => {
 render(<ApplicationChecklist userId="student" application={{ id: 'app' }} />)
 expect(await screen.findByText('Official transcript')).toBeInTheDocument()
 expect(screen.getByText('Add file for transcript')).toBeInTheDocument()
 expect(screen.getByText('2')).toBeInTheDocument()
 expect(screen.queryByText('Statement of Purpose')).not.toBeInTheDocument()
})
it('public mode displays only the public files passed in and never queries private requirements', () => {
 db.tables.length = 0
 render(<ApplicationChecklist publicMode readOnly userId="other" application={{ id: 'public', documents: { transcript: [{ id: 'f', title: 'Public file' }] } }} />)
 expect(screen.getByText('Public file')).toBeInTheDocument()
 expect(db.tables).toEqual([])
})

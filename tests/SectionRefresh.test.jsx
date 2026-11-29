// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
const api = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn() }))
vi.mock('../src/Services/projectsApi', () => ({
  listProjects: api.list, updateProject: api.update,
  createProject: vi.fn(), deleteProject: vi.fn(), duplicateProject: vi.fn(), restoreProject: vi.fn(),
}))
import { useProjects } from '../src/hooks/useProjects'
it('keeps section data visible while refreshing and does not replace a newer edit', async () => {
 let finish
 api.list.mockReset().mockResolvedValueOnce([{ id: 'p', title: 'Old' }]).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
 api.update.mockResolvedValue({ id: 'p', title: 'Edited' })
 const { result, rerender } = renderHook(({ active }) => useProjects('student', active), { initialProps: { active: true } })
 await waitFor(() => expect(result.current.items[0]?.title).toBe('Old'))
 rerender({ active: false }); rerender({ active: true })
 await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2))
 expect(result.current.loading).toBe(false)
 expect(result.current.items[0].title).toBe('Old')
 await act(async () => { await result.current.update('p', { title: 'Edited' }) })
 await act(async () => { finish([{ id: 'p', title: 'Stale' }]) })
 expect(result.current.items[0].title).toBe('Edited')
})
it('prefetches while hidden and shows cached rows when first activated', async () => {
 api.list.mockReset().mockResolvedValue([{ id: 'p', title: 'Prefetched' }])
 const { result, rerender } = renderHook(({ active }) => useProjects('student', active, true), { initialProps: { active: false } })
 await waitFor(() => expect(result.current.items[0]?.title).toBe('Prefetched'))
 rerender({ active: true })
 expect(result.current.items[0].title).toBe('Prefetched')
 expect(result.current.loading).toBe(false)
})

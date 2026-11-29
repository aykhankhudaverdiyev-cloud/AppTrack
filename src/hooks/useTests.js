/** ============================================================================
 * useTests — one hook for the Test Scores list (spec §4)
 * ============================================================================
 * Optimistic with rollback. Best-attempt toggling goes through one DB call
 * (rpc('set_best_test_attempt', …)); sections are saved atomically with
 * rpc('save_test_sections', …).
 * ============================================================================ */

import { useCallback, useEffect, useRef, useState } from 'react'
import { rowFromDraft } from '../utils/tests.js'
import {
  createTest, deleteTest, duplicateTest, listTests, restoreTest, saveSections as saveSectionsApi, setBestTest, updateTest,
} from '../Services/testsApi'

export function useTests(userId, active = true, prefetch = false) {
  const [items, setItemsState] = useState([])
  const revision = useRef(0)
  const loaded = useRef(false)
  const setItems = useCallback((value) => { revision.current += 1; setItemsState(value) }, [])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const itemsRef = useRef(items)

  useEffect(() => { itemsRef.current = items }, [items])

  useEffect(() => {
    if (!userId || (!active && (!prefetch || loaded.current))) return undefined
    let cancelled = false
    const startedAt = revision.current
    Promise.resolve().then(async () => {
      if (cancelled) return
      if (!loaded.current) setLoading(true)
      setError('')
      try {
        const rows = await listTests(userId)
        if (!cancelled && revision.current === startedAt) { setItemsState(rows); loaded.current = true }
      } catch (cause) {
        if (!cancelled) setError(cause?.message || 'Could not load your test scores.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })
    return () => { cancelled = true }
  }, [userId, attempt, active, prefetch])

  const retry = useCallback(() => setAttempt((value) => value + 1), [])

  const create = useCallback(async (draft) => {
    const created = await createTest(userId, draft)
    setItems((prev) => [...prev, created])
    return created
  }, [userId, setItems])

  const update = useCallback(async (id, draft) => {
    const snapshot = itemsRef.current
    const before = snapshot.find((item) => item.id === id)
    if (!before) return null
    const optimistic = { ...before, ...rowFromDraft(draft), is_best: before.is_best }
    setItems((prev) => prev.map((item) => (item.id === id ? optimistic : item)))
    try {
      const saved = await updateTest(userId, id, draft)
      setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...saved } : item)))
      return saved
    } catch (cause) {
      setItems(snapshot)
      throw cause
    }
  }, [userId, setItems])

  const remove = useCallback(async (id) => {
    const snapshot = itemsRef.current
    const row = snapshot.find((item) => item.id === id)
    setItems((prev) => prev.filter((item) => item.id !== id))
    try {
      await deleteTest(userId, id)
      return { row }
    } catch (cause) {
      setItems(snapshot)
      throw cause
    }
  }, [userId, setItems])

  const saveSections = useCallback(async (id, sections) => {
    await saveSectionsApi(id, sections)
    setItems((prev) => prev.map((item) => item.id === id ? {
      ...item, sections: sections.filter((s) => s.section.trim()).map((s, sort_order) => ({ ...s, sort_order })),
    } : item))
  }, [setItems])

  const restore = useCallback(async (row) => {
    const restored = await restoreTest(userId, row)
    setItems((prev) => [...prev, restored])
    if (row.sections?.length) await saveSections(restored.id, row.sections)
    if (row.is_best) {
      await setBestTest(restored.id, true)
      setItems(await listTests(userId))
    }
    return restored
  }, [userId, saveSections, setItems])

  const duplicate = useCallback(async (id) => {
    const source = itemsRef.current.find((item) => item.id === id)
    if (!source) throw new Error('That test no longer exists.')
    const copy = await duplicateTest(userId, source)
    setItems((prev) => [...prev, copy])
    if (source.sections?.length) await saveSections(copy.id, source.sections.map((s) => ({ ...s, id: crypto.randomUUID() })))
    return copy
  }, [userId, saveSections, setItems])

  const setBest = useCallback(async (id, on) => {
    await setBestTest(id, on)
    setItems(await listTests(userId))
  }, [userId, setItems])

  return { items, loading, error, retry, create, update, remove, restore, duplicate, setBest, saveSections }
}

export default useTests

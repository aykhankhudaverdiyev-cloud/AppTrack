// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import Select from '../src/components/section/Select'
it('supports arrow keys, enter, escape, selected state and a viewport portal', () => {
 const onChange = vi.fn()
 render(<Select aria-label="Round" value="a" options={[{ key:'a', label:'First' }, { key:'b', label:'Second' }]} onChange={onChange} />)
 const select = screen.getByRole('combobox', { name: 'Round' })
 fireEvent.keyDown(select, { key: 'ArrowDown' })
 expect(screen.getByRole('listbox').parentElement.parentElement).toBe(document.body)
 expect(screen.getByRole('option', { name:'First' })).toHaveAttribute('aria-selected','true')
 fireEvent.keyDown(select, { key: 'ArrowDown' }); fireEvent.keyDown(select, { key: 'Enter' })
 expect(onChange).toHaveBeenCalledWith('b')
 fireEvent.click(select); fireEvent.keyDown(select, { key: 'Escape' })
 expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
})
it('filters long option lists', () => {
 render(<Select aria-label="Country" options={Array.from({ length: 10 }, (_, i) => ({ key:String(i), label:`Country ${i}` }))} />)
 fireEvent.click(screen.getByRole('combobox', { name:'Country' }))
 fireEvent.change(screen.getByLabelText('Search Country'), { target:{ value:'Country 9' } })
 expect(screen.getAllByRole('option')).toHaveLength(1)
 expect(screen.getByRole('option', { name:'Country 9' })).toBeInTheDocument()
})

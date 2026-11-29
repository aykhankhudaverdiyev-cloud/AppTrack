// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import RequirementStatus from '../src/components/section/RequirementStatus'
it('opens the status menu, navigates with arrows and chooses one status', () => {
 const change = vi.fn()
 render(<RequirementStatus label="Transcript status" value="not_started" onChange={change} />)
 fireEvent.click(screen.getByRole('button', { name: 'Transcript status' }))
 const menu = screen.getByRole('menu')
 const options = screen.getAllByRole('menuitemradio')
 expect(options).toHaveLength(5)
 options[0].focus(); fireEvent.keyDown(menu, { key: 'ArrowDown' })
 expect(options[1]).toHaveFocus()
 fireEvent.click(screen.getByRole('menuitemradio', { name: 'Submitted' }))
 expect(change).toHaveBeenCalledWith('submitted')
 expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})

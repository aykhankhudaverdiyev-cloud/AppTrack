import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { REQUIREMENT_STATUSES, statusLabel } from '../../utils/applicationRequirements'
import './section.css'

export default function RequirementStatus({ value = 'not_started', onChange, disabled = false, label = 'Requirement status', readOnly = false }) {
  const [open, setOpen] = useState(false)
  const root = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const outside = (event) => { if (!root.current?.contains(event.target)) setOpen(false) }
    const key = (event) => { if (event.key === 'Escape') { setOpen(false); root.current?.querySelector('button')?.focus() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key) }
  }, [open])
  const cls = `requirement-pill requirement-pill--${value}`
  if (readOnly) return <span className={cls}>{statusLabel(value)}</span>
  return <div className="requirement-menu" ref={root}>
    <button type="button" className={cls} aria-label={label} aria-expanded={open} aria-haspopup="menu" disabled={disabled} onClick={() => setOpen(!open)}>{statusLabel(value)} <ChevronDown size={14} /></button>
    {open && <div role="menu" className="requirement-menu__items" aria-label={`${label} options`} onKeyDown={(event) => {
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
      event.preventDefault()
      const buttons = [...event.currentTarget.querySelectorAll('button')]
      const index = buttons.indexOf(document.activeElement)
      buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus()
    }}>
      {REQUIREMENT_STATUSES.map((option) => <button type="button" role="menuitemradio" aria-checked={option.key === value} key={option.key} onClick={() => { setOpen(false); onChange?.(option.key) }}>{option.label}{option.key === value && <Check size={15} />}</button>)}
    </div>}
  </div>
}

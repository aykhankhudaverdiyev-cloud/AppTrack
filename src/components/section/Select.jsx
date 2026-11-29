import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import './section.css'

/** Accessible, viewport-positioned select shared by all forms. */
export default function Select({ id, value = '', onChange, options = [], placeholder = 'Select...', disabled = false, onBlur, 'aria-label': ariaLabel, 'aria-describedby': describedBy, 'aria-invalid': invalid }) {
  const listId = useId()
  const trigger = useRef(null)
  const popup = useRef(null)
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [active, setActive] = useState(0)
  const [position, setPosition] = useState(null)
  const normalized = useMemo(() => [{ key: '', label: placeholder }, ...options.map((option) => typeof option === 'string' ? { key: option, label: option } : option)], [options, placeholder])
  const visible = normalized.filter((option) => String(option.label).toLowerCase().includes(search.toLowerCase()))
  const selected = normalized.find((option) => String(option.key) === String(value ?? ''))
  const positionPopup = () => {
    const rect = trigger.current?.getBoundingClientRect()
    if (!rect) return
    const roomBelow = window.innerHeight - rect.bottom - 8
    const above = roomBelow < 240 && rect.top > roomBelow
    setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 180) - 8)), width: Math.min(Math.max(rect.width, 180), window.innerWidth - 16), maxHeight: Math.max(120, Math.min(320, above ? rect.top - 8 : roomBelow)), ...(above ? { bottom: window.innerHeight - rect.top + 5 } : { top: rect.bottom + 5 }) })
  }
  const show = () => { if (disabled) return; setSearch(''); setActive(Math.max(0, normalized.findIndex((option) => String(option.key) === String(value ?? '')))); positionPopup(); setOpen(true) }
  const close = (focus = false) => { setOpen(false); if (focus) trigger.current?.focus(); onBlur?.() }
  const choose = (option) => { if (!option || option.disabled) return; onChange?.(String(option.key) || null); close(true) }
  useEffect(() => {
    if (!open) return undefined
    const outside = (event) => { if (!trigger.current?.contains(event.target) && !popup.current?.contains(event.target)) close() }
    const reposition = () => positionPopup()
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => { document.removeEventListener('pointerdown', outside); window.removeEventListener('resize', reposition); window.removeEventListener('scroll', reposition, true) }
    // The listeners use the current trigger; selection does not depend on stale values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const keyDown = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); close(true); return }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) { show(); return }
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActive((index) => Math.max(0, Math.min(visible.length - 1, index + delta)))
      return
    }
    if (event.key === 'Enter' && open) { event.preventDefault(); choose(visible[active]); return }
    if ((event.key === 'Enter' || event.key === ' ') && !open) { event.preventDefault(); show() }
  }
  return <>
    <button id={id} ref={trigger} type="button" className="shared-select" role="combobox" aria-label={ariaLabel} aria-describedby={describedBy} aria-invalid={invalid} aria-expanded={open} aria-controls={open ? listId : undefined} aria-haspopup="listbox" disabled={disabled} onClick={() => open ? close() : show()} onKeyDown={keyDown} onBlur={(event) => { if (!open && !popup.current?.contains(event.relatedTarget)) onBlur?.() }}>
      <span>{selected?.label || placeholder}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && position && createPortal(<div className="shared-select__popup" style={position} ref={popup} onKeyDown={keyDown}>
      {options.length > 8 && <input className="shared-select__search" aria-label={`Search ${ariaLabel || 'options'}`} placeholder="Search…" value={search} onChange={(event) => { setSearch(event.target.value); setActive(0) }} />}
      <div role="listbox" id={listId} aria-label={ariaLabel || 'Options'}>
        {visible.map((option, index) => <button type="button" role="option" aria-selected={String(option.key) === String(value ?? '')} key={String(option.key)} disabled={option.disabled} className={index === active ? 'shared-select__option shared-select__option--active' : 'shared-select__option'} onMouseMove={() => setActive(index)} onClick={() => choose(option)}>{option.label}{String(option.key) === String(value ?? '') && <Check size={16} aria-hidden="true" />}</button>)}
        {!visible.length && <p className="shared-select__empty">No matches</p>}
      </div>
    </div>, document.body)}
  </>
}

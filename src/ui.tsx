import { createPortal } from 'react-dom'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { CaretDown, Check, X } from '@phosphor-icons/react'

export const uid = () => crypto.randomUUID?.() ?? Math.random().toString(36).slice(2)
export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`
export const round = (value: number) => Math.round(value * 10) / 10
export const today = (date = new Date()) => {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
const noon = (date: string) => new Date(`${date}T12:00:00`)
export const shortDate = (date: string) =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.slice(0, 4) === today().slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(noon(date))
export const longDate = (date: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(noon(date))

export function DumbbellMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect x="5" y="22" width="8" height="20" rx="4" fill="currentColor" />
      <rect x="15" y="14" width="10" height="36" rx="5" fill="currentColor" />
      <rect x="23" y="28" width="18" height="8" fill="currentColor" />
      <rect x="39" y="14" width="10" height="36" rx="5" fill="currentColor" />
      <rect x="51" y="22" width="8" height="20" rx="4" fill="currentColor" />
    </svg>
  )
}

type PressableProps = {
  children: ReactNode
  className?: string
  onClick?: () => void
  type?: 'button' | 'submit'
  disabled?: boolean
  ariaLabel?: string
  pressed?: boolean
}
export function Pressable({
  children,
  className = '',
  onClick,
  type = 'button',
  disabled,
  ariaLabel,
  pressed,
}: PressableProps) {
  const reduced = useReducedMotion()
  return (
    <motion.button
      type={type}
      className={className}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      whileTap={disabled || reduced ? undefined : { y: 2, scale: 0.975 }}
      transition={{ type: 'spring', stiffness: 520, damping: 28 }}
    >
      {children}
    </motion.button>
  )
}

export function PageHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <header className="page-header">
      <h1>{title}</h1>
      {action}
    </header>
  )
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select, textarea, a[href], [tabindex="0"]'

/** Lifts a sheet out of the page it was opened from, so nothing on screen, such as the rest timer, can cover it. */
const SheetPortal = ({ children }: { children: ReactNode }) =>
  createPortal(children, document.querySelector('.app-shell') ?? document.body)

type SheetProps = { title: string; onClose: () => void; children: ReactNode; wide?: boolean }
export function Sheet({ title, onClose, children, wide }: SheetProps) {
  const panel = useRef<HTMLElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    panel.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') return close.current()
      if (event.key !== 'Tab' || !panel.current) return
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
      const first = items[0]
      const last = items.at(-1)
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
  }, [])
  return (
    <SheetPortal>
      <motion.div className="sheet-layer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
        <button className="sheet-scrim" onClick={onClose} aria-label="Close" tabIndex={-1} />
        <motion.section
          ref={panel}
          tabIndex={-1}
          className={wide ? 'sheet wide' : 'sheet'}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', stiffness: 330, damping: 32 }}
        >
          <div className="sheet-handle" />
          <header>
            <h2>{title}</h2>
            <Pressable className="icon-button" onClick={onClose} ariaLabel="Close">
              <X />
            </Pressable>
          </header>
          <div className="sheet-body">{children}</div>
        </motion.section>
      </motion.div>
    </SheetPortal>
  )
}

type Confirm = { title: string; text: ReactNode; action: string; cancel?: string; danger?: boolean }
export function ConfirmSheet({
  title,
  text,
  action,
  cancel = 'Cancel',
  danger = true,
  onConfirm,
  onCancel,
  onClose,
}: Confirm & { onConfirm: () => void; onCancel?: () => void; onClose: () => void }) {
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="confirm-copy">{text}</p>
      <div className="sheet-footer">
        <Pressable className="secondary-button" onClick={onCancel ?? onClose}>
          {cancel}
        </Pressable>
        <Pressable className={danger ? 'danger-button' : 'primary-button'} onClick={onConfirm}>
          {action}
        </Pressable>
      </div>
    </Sheet>
  )
}

type Choice = { value: string; label: string; description?: string }
type ChoiceMenuProps = { label: string; value: string; options: Choice[]; onChange: (value: string) => void }
export function ChoiceMenu({ label, value, options, onChange }: ChoiceMenuProps) {
  const [open, setOpen] = useState(false)
  const selected = options.find(option => option.value === value)
  return (
    <>
      <Pressable
        className="choice-button"
        onClick={() => setOpen(true)}
        ariaLabel={`${label}: ${selected?.label ?? 'choose'}`}
      >
        <span>{selected?.label ?? 'Choose'}</span>
        <CaretDown weight="bold" />
      </Pressable>
      <AnimatePresence>
        {open && (
          <Sheet title={label} onClose={() => setOpen(false)}>
            <div className="choice-list">
              {options.map(option => (
                <Pressable
                  key={option.value}
                  pressed={option.value === value}
                  className={option.value === value ? 'choice-option selected' : 'choice-option'}
                  onClick={() => {
                    onChange(option.value)
                    setOpen(false)
                  }}
                >
                  <span>
                    <strong>{option.label}</strong>
                    {option.description && <small>{option.description}</small>}
                  </span>
                  {option.value === value && <Check weight="bold" />}
                </Pressable>
              ))}
            </div>
          </Sheet>
        )}
      </AnimatePresence>
    </>
  )
}

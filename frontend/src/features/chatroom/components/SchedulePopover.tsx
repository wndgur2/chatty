import { useEffect, useId, useRef, useState } from 'react'
import { apiErrorMessage } from '../../connectors/lib/connectorUi'
import { CalendarClock, X } from 'lucide-react'
import Button from '../../../shared/ui/Button'
import type { ScheduleRepeat } from '../../../types/api'
import {
  REPEAT_LABELS,
  describeSchedule,
  fromLocalInputValue,
  quickPicks,
  toLocalInputValue,
} from '../lib/schedule'

interface SchedulePopoverProps {
  /** The message that will be scheduled (the composer text). */
  message: string
  onSchedule: (sendAt: Date, repeat: ScheduleRepeat) => Promise<void>
  disabled?: boolean
}

/** Clock button next to Send that schedules the typed message. */
export default function SchedulePopover({ message, onSchedule, disabled }: SchedulePopoverProps) {
  const [open, setOpen] = useState(false)
  const [when, setWhen] = useState('')
  const [repeat, setRepeat] = useState<ScheduleRepeat>('none')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const id = useId()

  const picks = open ? quickPicks() : []
  const sendAt = fromLocalInputValue(when)
  const inPast = !!sendAt && sendAt.getTime() < Date.now()
  const hasText = !!message.trim()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node
      if (!panelRef.current?.contains(target) && !buttonRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onClick)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onClick)
    }
  }, [open])

  const toggle = () => {
    if (!open) {
      setWhen(
        toLocalInputValue(
          quickPicks().find((p) => p.date.getHours() === 9)?.date ?? quickPicks()[0].date,
        ),
      )
      setRepeat('none')
      setError('')
    }
    setOpen(!open)
  }

  const submit = async () => {
    if (!sendAt || inPast || !hasText) return
    setSaving(true)
    setError('')
    try {
      await onSchedule(sendAt, repeat)
      setOpen(false)
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not schedule the message.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        className="inline-flex h-11 w-11 items-center justify-center rounded-full text-gray-500 hover:bg-gray-100 hover:text-gray-800 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-50 disabled:pointer-events-none"
        onClick={toggle}
        disabled={disabled}
        aria-label="Schedule message"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title="Schedule message"
      >
        <CalendarClock className="h-5 w-5" />
      </button>

      {open ? (
        <div
          ref={panelRef}
          id={id}
          role="dialog"
          aria-label="Schedule message"
          onKeyDown={(e) => {
            // The popover sits inside the composer form: Enter here must
            // schedule, not send the message now.
            if (e.key !== 'Enter' || e.target instanceof HTMLButtonElement) return
            e.preventDefault()
            void submit()
          }}
          className="absolute bottom-full right-0 mb-2 w-80 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-gray-200 bg-white p-4 shadow-xl z-30 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900">Schedule message</h3>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md p-1 text-gray-400 hover:text-gray-700 cursor-pointer"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {hasText ? (
            <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700 line-clamp-2 break-words">
              {message.trim()}
            </p>
          ) : (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Type the message first, then pick when to send it.
            </p>
          )}

          <div className="flex flex-wrap gap-1.5">
            {picks.map((pick) => {
              const value = toLocalInputValue(pick.date)
              const active = value === when
              return (
                <button
                  key={pick.label}
                  type="button"
                  onClick={() => setWhen(value)}
                  aria-pressed={active}
                  className={
                    'rounded-full border px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ' +
                    (active
                      ? 'border-brand-500 bg-brand-50 text-brand-700'
                      : 'border-gray-200 text-gray-600 hover:bg-gray-50')
                  }
                >
                  {pick.label}
                </button>
              )
            })}
          </div>

          <div className="grid grid-cols-1 gap-2">
            <label className="text-xs font-medium text-gray-600">
              Date and time
              <input
                type="datetime-local"
                value={when}
                min={toLocalInputValue(new Date())}
                onChange={(e) => setWhen(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </label>
            <label className="text-xs font-medium text-gray-600">
              Repeat
              <select
                value={repeat}
                onChange={(e) => setRepeat(e.target.value as ScheduleRepeat)}
                className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                {(Object.keys(REPEAT_LABELS) as ScheduleRepeat[]).map((key) => (
                  <option key={key} value={key}>
                    {REPEAT_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <p className="text-xs text-gray-500" aria-live="polite">
            {inPast
              ? 'That time has passed. Pick a later one.'
              : sendAt
                ? `Sends ${describeSchedule(sendAt, repeat)}. You'll get a notification when your buddy replies.`
                : 'Pick a date and time.'}
          </p>
          {error ? <p className="text-xs text-red-600">{error}</p> : null}

          <Button type="button" onClick={submit} disabled={!hasText || !sendAt || inPast || saving}>
            {saving ? 'Scheduling...' : 'Schedule'}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

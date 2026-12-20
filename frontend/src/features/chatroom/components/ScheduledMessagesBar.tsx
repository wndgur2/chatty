import { useState } from 'react'
import { CalendarClock, ChevronDown, Repeat, X } from 'lucide-react'
import type { ScheduledMessage } from '../../../types/api'
import { REPEAT_LABELS, formatWhen } from '../lib/schedule'

interface ScheduledMessagesBarProps {
  items: ScheduledMessage[]
  onCancel: (id: string) => void
}

/** "2 scheduled" above the composer; opens a list with cancel buttons. */
export default function ScheduledMessagesBar({ items, onCancel }: ScheduledMessagesBarProps) {
  const [open, setOpen] = useState(false)
  if (items.length === 0) return null
  const next = items[0]

  return (
    <div className="max-w-4xl mx-auto mb-2">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 rounded-xl bg-brand-50 px-3 py-1.5 text-left text-xs text-brand-800 hover:bg-brand-100 cursor-pointer"
      >
        <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="font-medium shrink-0">
          {items.length === 1 ? '1 scheduled' : `${items.length} scheduled`}
        </span>
        <span className="truncate text-brand-700/80">
          Next: {formatWhen(new Date(next.sendAt))} · {next.content}
        </span>
        <ChevronDown
          className={`ml-auto h-3.5 w-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <ul className="mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-gray-200 bg-white divide-y divide-gray-100">
          {items.map((item) => (
            <li key={item.id} className="flex items-start gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-gray-900 line-clamp-2 break-words">{item.content}</p>
                <p className="mt-0.5 flex items-center gap-1 text-xs text-gray-500">
                  {formatWhen(new Date(item.sendAt))}
                  {item.repeat !== 'none' ? (
                    <>
                      <Repeat className="h-3 w-3" aria-hidden="true" />
                      {REPEAT_LABELS[item.repeat]}
                    </>
                  ) : null}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onCancel(item.id)}
                className="rounded-md p-1 text-gray-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                aria-label={`Cancel scheduled message: ${item.content}`}
                title="Cancel"
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

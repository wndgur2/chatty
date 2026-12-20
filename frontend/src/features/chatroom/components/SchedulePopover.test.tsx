import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import SchedulePopover from './SchedulePopover'

describe('SchedulePopover', () => {
  it('schedules the typed message for the picked time and repeat', async () => {
    const onSchedule = vi.fn().mockResolvedValue(undefined)
    render(<SchedulePopover message="Morning brief please" onSchedule={onSchedule} />)

    fireEvent.click(screen.getByRole('button', { name: 'Schedule message' }))
    expect(screen.getByRole('dialog', { name: 'Schedule message' })).toBeTruthy()
    expect(screen.getByText('Morning brief please')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Date and time'), {
      target: { value: '2099-01-05T09:00' },
    })
    fireEvent.change(screen.getByLabelText('Repeat'), { target: { value: 'weekdays' } })
    expect(screen.getByText(/Every weekday/, { selector: 'p' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))

    await waitFor(() =>
      expect(onSchedule).toHaveBeenCalledWith(new Date(2099, 0, 5, 9, 0), 'weekdays'),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('asks for text first and refuses past times', () => {
    render(<SchedulePopover message="  " onSchedule={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Schedule message' }))

    expect(screen.getByText(/Type the message first/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Schedule' })).toHaveProperty('disabled', true)

    fireEvent.change(screen.getByLabelText('Date and time'), {
      target: { value: '2000-01-01T09:00' },
    })
    expect(screen.getByText(/That time has passed/)).toBeTruthy()
  })

  it('shows the server error and stays open', async () => {
    const onSchedule = vi.fn().mockRejectedValue(
      Object.assign(new Error('Request failed with status code 400'), {
        response: { data: { message: 'A chat can have up to 20 scheduled messages.' } },
      }),
    )
    render(<SchedulePopover message="hi" onSchedule={onSchedule} />)
    fireEvent.click(screen.getByRole('button', { name: 'Schedule message' }))
    fireEvent.change(screen.getByLabelText('Date and time'), {
      target: { value: '2099-01-05T09:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))

    expect(await screen.findByText(/up to 20 scheduled/)).toBeTruthy()
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('schedules on Enter instead of sending the composer form', async () => {
    const onSchedule = vi.fn().mockResolvedValue(undefined)
    const onSend = vi.fn((e: React.FormEvent) => e.preventDefault())
    render(
      <form onSubmit={onSend}>
        <SchedulePopover message="Pay rent" onSchedule={onSchedule} />
        <button type="submit">Send</button>
      </form>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Schedule message' }))
    const input = screen.getByLabelText('Date and time')
    fireEvent.change(input, { target: { value: '2099-01-05T09:00' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(onSchedule).toHaveBeenCalled())
    expect(onSend).not.toHaveBeenCalled()
  })

  it('closes on Escape', () => {
    render(<SchedulePopover message="hi" onSchedule={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Schedule message' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

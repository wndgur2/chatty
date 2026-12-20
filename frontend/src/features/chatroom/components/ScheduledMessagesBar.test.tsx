import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ScheduledMessagesBar from './ScheduledMessagesBar'
import type { ScheduledMessage } from '../../../types/api'

const item = (
  id: string,
  content: string,
  repeat: ScheduledMessage['repeat'],
): ScheduledMessage => ({
  id,
  chatroomId: '1',
  content,
  sendAt: '2099-01-05T00:00:00Z',
  repeat,
  timezone: 'UTC',
  createdAt: '2026-12-20T00:00:00Z',
})

describe('ScheduledMessagesBar', () => {
  it('renders nothing without scheduled messages', () => {
    const { container } = render(<ScheduledMessagesBar items={[]} onCancel={vi.fn()} />)
    expect(container.innerHTML).toBe('')
  })

  it('lists scheduled messages and cancels one', () => {
    const onCancel = vi.fn()
    render(
      <ScheduledMessagesBar
        items={[item('1', 'Daily brief', 'daily'), item('2', 'Pay rent', 'none')]}
        onCancel={onCancel}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /2 scheduled/ }))
    expect(screen.getByText(/Every day/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel scheduled message: Pay rent' }))
    expect(onCancel).toHaveBeenCalledWith('2')
  })
})

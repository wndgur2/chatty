import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import BuddyModelSettingsFields from './BuddyModelSettingsFields'
import { DEFAULT_MODEL_SETTINGS, creativityLevel, sameModelSettings } from '../lib/modelSettings'
import type { BuddyModelSettings } from '../../../types/api'

const models = vi.hoisted(() => ({
  current: {
    defaultModel: 'qwen2.5:1.5b',
    models: [
      { id: 'qwen2.5:1.5b', label: 'Qwen2.5 1.5B', sizeBytes: 986_000_000, supportsTools: true },
      { id: 'gemma3:4b', label: 'Gemma3 4B', sizeBytes: 3_300_000_000, supportsTools: false },
    ],
  },
}))

vi.mock('../hooks/useChatModels', () => ({
  useChatModels: () => ({ data: models.current, isLoading: false, isError: false }),
}))

function Harness({
  initial,
  onChange,
}: {
  initial: BuddyModelSettings
  onChange: (v: BuddyModelSettings) => void
}) {
  const [value, setValue] = useState(initial)
  return (
    <BuddyModelSettingsFields
      idPrefix="t"
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
    />
  )
}

describe('BuddyModelSettingsFields', () => {
  it('lists installed models under the server default', () => {
    render(<Harness initial={DEFAULT_MODEL_SETTINGS} onChange={vi.fn()} />)
    const select = screen.getByLabelText('Brain') as HTMLSelectElement
    expect([...select.options].map((o) => o.text)).toEqual([
      'Server default (Qwen2.5 1.5B)',
      'Qwen2.5 1.5B · 940 MB',
      'Gemma3 4B · 3.1 GB',
    ])
  })

  it('changes model, creativity and reply length', () => {
    const onChange = vi.fn()
    render(<Harness initial={DEFAULT_MODEL_SETTINGS} onChange={onChange} />)

    fireEvent.change(screen.getByLabelText('Brain'), { target: { value: 'gemma3:4b' } })
    expect(screen.getByText('This model cannot use connected apps.')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Precise' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Short' }))

    expect(onChange).toHaveBeenLastCalledWith({
      chatModel: 'gemma3:4b',
      creativity: 0.2,
      replyLength: 'short',
    })
    expect(screen.getByRole('radio', { name: 'Short' }).getAttribute('aria-checked')).toBe('true')
  })

  it('keeps a removed model visible and explains it', () => {
    render(
      <Harness initial={{ ...DEFAULT_MODEL_SETTINGS, chatModel: 'old:7b' }} onChange={vi.fn()} />,
    )
    expect(screen.getByRole('option', { name: 'old:7b (not installed)' })).toBeTruthy()
    expect(screen.getByText(/removed from the server/)).toBeTruthy()
  })

  it('maps creativity values and compares settings', () => {
    expect(creativityLevel(null)).toBe('balanced')
    expect(creativityLevel(0.2)).toBe('precise')
    expect(creativityLevel(1.2)).toBe('creative')
    expect(
      sameModelSettings(DEFAULT_MODEL_SETTINGS, {
        ...DEFAULT_MODEL_SETTINGS,
        replyLength: 'normal',
      }),
    ).toBe(true)
  })
})

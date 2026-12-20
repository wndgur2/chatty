import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BuddyModelSettingsFields from './BuddyModelSettingsFields'
import { DEFAULT_MODEL_SETTINGS, creativityLevel, sameModelSettings } from '../lib/modelSettings'
import type { BuddyModelSettings } from '../../../types/api'

const models = vi.hoisted(() => ({
  current: {
    defaultModel: 'qwen2.5:1.5b',
    models: [
      { id: 'qwen2.5:1.5b', label: 'Qwen2.5 1.5B', sizeBytes: 986_000_000, supportsTools: true },
      { id: 'gemma3:4b', label: 'Gemma3 4B', sizeBytes: 3_300_000_000, supportsTools: false },
      {
        id: 'anthropic/claude-sonnet-5.5',
        label: 'Claude Sonnet 5.5',
        tier: 'paid',
        provider: 'anthropic',
        supportsTools: true,
        pricePerMillion: { input: 2, output: 10 },
      },
      {
        id: 'openai/gpt-6-luna',
        label: 'GPT-6 Luna',
        tier: 'paid',
        provider: 'openai',
        pricePerMillion: { input: 0.1, output: 0.5 },
      },
    ],
    paidDailyLimit: 100,
    wonPerUsd: 1885,
  },
}))

const auth = vi.hoisted(() => ({ user: { id: 1 } as unknown }))
vi.mock('../../../shared/stores/authStore', () => ({
  useAuthStore: (select: (s: { user: unknown }) => unknown) => select({ user: auth.user }),
}))

const billing = vi.hoisted(() => ({ current: { balanceWon: 4200 } as { balanceWon: number } }))
vi.mock('../../billing/hooks/useBilling', () => ({
  useBilling: () => ({ data: billing.current }),
}))
vi.mock('react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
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
  beforeEach(() => {
    auth.user = { id: 1 }
  })

  it('lists free models, then paid ones by company with prices', () => {
    auth.user = { id: 1 }
    render(<Harness initial={DEFAULT_MODEL_SETTINGS} onChange={vi.fn()} />)
    const select = screen.getByLabelText('Brain') as HTMLSelectElement
    expect([...select.querySelectorAll('optgroup')].map((g) => g.label)).toEqual([
      'Free',
      'Paid · Anthropic',
      'Paid · OpenAI',
    ])
    expect([...select.options].map((o) => o.text)).toEqual([
      'Server default (Qwen2.5 1.5B)',
      'Qwen2.5 1.5B · 940 MB',
      'Gemma3 4B · 3.1 GB',
      'Claude Sonnet 5.5 · $2 / $10 per 1M tokens (about ₩17 a reply)',
      'GPT-6 Luna · $0.1 / $0.5 per 1M tokens (about ₩0.8 a reply)',
    ])
    expect([...select.options].some((o) => o.disabled)).toBe(false)
  })

  it('shows the credit balance when a paid model is picked', () => {
    auth.user = { id: 1 }
    const onChange = vi.fn()
    render(<Harness initial={DEFAULT_MODEL_SETTINGS} onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('Brain'), {
      target: { value: 'anthropic/claude-sonnet-5.5' },
    })
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ chatModel: 'anthropic/claude-sonnet-5.5' }),
    )
    expect(screen.getByText(/Balance ₩4,200/)).toBeTruthy()
    expect(screen.getByText('Add credit')).toBeTruthy()

    billing.current = { balanceWon: -3 }
    fireEvent.change(screen.getByLabelText('Brain'), { target: { value: 'openai/gpt-6-luna' } })
    expect(screen.getByText(/No credit left/)).toBeTruthy()
    billing.current = { balanceWon: 4200 }
  })

  it('asks guests to sign in for paid models', () => {
    auth.user = null
    render(<Harness initial={DEFAULT_MODEL_SETTINGS} onChange={vi.fn()} />)
    const select = screen.getByLabelText('Brain') as HTMLSelectElement
    const paid = [...select.options].filter((o) => o.value.includes('/'))
    expect(paid.every((o) => o.disabled)).toBe(true)
    expect(screen.getByText(/Sign in to use paid models/)).toBeTruthy()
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
    expect(screen.getByRole('option', { name: 'old:7b (not available)' })).toBeTruthy()
    expect(screen.getByText(/no longer available/)).toBeTruthy()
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

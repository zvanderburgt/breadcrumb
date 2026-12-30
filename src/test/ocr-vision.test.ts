import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyBackup, collectBackup, parseBackup, serializeBackup } from '@/lib/backup'
import {
  extractGroceryItems, getActiveOcrModel, getOcrProvider, getOcrProviderLabel,
  isOcrProviderConfigured, setOcrApiKey, setOcrProvider,
} from '@/lib/ocr-provider'
import { GROCERY_PROMPT } from '@/lib/ocr-shared'
import { setVisionModel } from '@/lib/ocr-vision'

const image = 'data:image/jpeg;base64,AAAA'
const groceries = '[{"item":"eggs","quantity":"half dozen"}]'
const request = vi.fn()

beforeEach(() => {
  vi.stubGlobal('fetch', request)
  setOcrApiKey('codex', 'openai-secret')
  setOcrApiKey('claude', 'anthropic-secret')
})

afterEach(() => {
  sessionStorage.clear()
  vi.unstubAllGlobals()
  request.mockReset()
})

describe('vision providers', () => {
  it('sends an OpenAI Responses request and skips reasoning before the assistant message', async () => {
    setOcrProvider('codex')
    expect(getOcrProviderLabel()).toBe('Codex')
    setVisionModel('codex', 'gpt-5.3-codex')
    request.mockResolvedValue(Response.json({
      status: 'completed',
      output: [
        { type: 'reasoning', summary: [] },
        { type: 'message', content: [{ type: 'output_text', text: groceries }] },
      ],
    }))
    expect(await extractGroceryItems(image)).toEqual([{ item: 'eggs', quantity: 6 }])
    const [url, init] = request.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/responses')
    expect(init.headers.Authorization).toBe('Bearer openai-secret')
    expect(JSON.stringify(init)).not.toContain('anthropic-secret')
    expect(JSON.parse(init.body)).toMatchObject({
      model: 'gpt-5.3-codex',
      store: false,
      input: [{ role: 'user', content: [
        { type: 'input_image', image_url: image },
        { type: 'input_text', text: GROCERY_PROMPT },
      ] }],
    })
  })

  it('uses Anthropic Messages with raw base64 and reads only text blocks', async () => {
    setOcrProvider('claude')
    expect(getOcrProviderLabel()).toBe('Claude')
    setVisionModel('claude', 'claude-sonnet-5-6')
    request.mockResolvedValue(Response.json({
      content: [{ type: 'thinking', thinking: 'skip' }, { type: 'text', text: groceries }],
    }))
    expect(await extractGroceryItems(image)).toEqual([{ item: 'eggs', quantity: 6 }])
    const [url, init] = request.mock.calls[0]
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    expect(init.headers).toMatchObject({
      'x-api-key': 'anthropic-secret',
      'anthropic-version': expect.any(String),
      'anthropic-dangerous-direct-browser-access': 'true',
    })
    expect(JSON.stringify(init)).not.toContain('openai-secret')
    expect(JSON.parse(init.body)).toMatchObject({
      model: 'claude-sonnet-5-6',
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } },
        { type: 'text', text: GROCERY_PROMPT },
      ] }],
    })
  })

  it.each(['codex', 'claude'] as const)('requires a separate key and image for %s', async provider => {
    setOcrProvider(provider)
    await expect(extractGroceryItems('bad image')).rejects.toThrow(/image/i)
    setOcrApiKey(provider, ' ')
    expect(isOcrProviderConfigured()).toBe(false)
    await expect(extractGroceryItems(image)).rejects.toThrow(/key not configured/i)
    expect(request).not.toHaveBeenCalled()
  })

  it('keeps the provider chosen at capture when the saved preference changes', async () => {
    setOcrProvider('codex')
    const capturedWith = getOcrProvider()
    setOcrProvider('claude')
    request.mockResolvedValue(Response.json({
      output: [{ type: 'message', content: [{ type: 'output_text', text: '[]' }] }],
    }))
    expect(await extractGroceryItems(image, capturedWith)).toEqual([])
    expect(request.mock.calls[0][0]).toBe('https://api.openai.com/v1/responses')
  })

  it('restores model preferences without persisting credentials', () => {
    setOcrProvider('claude')
    setVisionModel('claude', 'claude-sonnet-5-6')
    setVisionModel('codex', 'gpt-5.3-codex')
    const backup = serializeBackup(collectBackup(localStorage))
    expect(backup).not.toContain('secret')
    localStorage.clear()
    sessionStorage.clear()
    const parsed = parseBackup(backup)
    if (!parsed.ok) throw new Error(parsed.error)
    applyBackup(localStorage, parsed.backup)
    expect(getOcrProvider()).toBe('claude')
    expect(getActiveOcrModel()).toBe('claude-sonnet-5-6')
    expect(getActiveOcrModel('codex')).toBe('gpt-5.3-codex')
    expect(isOcrProviderConfigured()).toBe(false)
  })

  it.each([
    ['codex', { status: 'incomplete' }, /finish/],
    ['claude', { stop_reason: 'max_tokens' }, /finish/],
    ['claude', { stop_reason: 'refusal' }, /declined/],
    ['codex', { output: [] }, /no text/],
  ] as const)('rejects unfinished or missing %s results', async (provider, response, message) => {
    setOcrProvider(provider)
    request.mockResolvedValue(Response.json(response))
    await expect(extractGroceryItems(image)).rejects.toThrow(message)
  })

  it('reports an invalid key without including the provider error body', async () => {
    setOcrProvider('codex')
    request.mockResolvedValue(Response.json({ error: { message: 'key openai-secret' } }, { status: 401 }))
    await expect(extractGroceryItems(image)).rejects.toThrow(/^Check your OpenAI API key in Settings\.$/)
    expect(request).toHaveBeenCalledOnce()
  })
})

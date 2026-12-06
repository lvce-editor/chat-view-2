import { expect, test } from '@jest/globals'
import { createEvent } from '../src/parts/ChatTask/ChatTask.ts'
import {
  defaultContextWindow,
  estimateInputTokens,
  getCompactedInput,
  getContextWindow,
  getRecentUserMessages,
  getSummaryRequestInput,
  shouldCompact,
  summaryInstructions,
} from '../src/parts/ContextCompaction/ContextCompaction.ts'

test('uses model-family context windows with a conservative default', () => {
  expect(getContextWindow('claude/claude-sonnet-4-5')).toBe(200_000)
  expect(getContextWindow('gpt-5.4')).toBe(272_000)
  expect(getContextWindow('openai/gpt-5.4-mini')).toBe(272_000)
  expect(getContextWindow('gpt-4.1')).toBe(1_000_000)
  expect(getContextWindow('openrouter/vendor/model')).toBe(defaultContextWindow)
  expect(getContextWindow('custom/local/llama')).toBe(defaultContextWindow)
})

test('compacts only when the expected request crosses 80% of the window', () => {
  const input = [{ content: 'x'.repeat(4000), role: 'user' as const }]
  expect(estimateInputTokens(input)).toBe(1000)
  expect(
    shouldCompact({ contextWindow: 10_000, input, usage: undefined }),
  ).toBe(false)
  expect(
    shouldCompact({
      contextWindow: 10_000,
      input,
      usage: { inputTokens: 6000, outputTokens: 999 },
    }),
  ).toBe(false)
  expect(
    shouldCompact({
      contextWindow: 10_000,
      input,
      usage: { inputTokens: 6000, outputTokens: 1000 },
    }),
  ).toBe(true)
})

test('summary input answers pending tool calls before asking for a summary', () => {
  const longOutput = 'a'.repeat(20_000)
  const summaryInput = getSummaryRequestInput([
    { callId: 'call-1', output: longOutput, type: 'function-call-output' },
    { content: 'User steering update:\nAlso fix tests', role: 'user' },
  ])
  expect(summaryInput).toHaveLength(2)
  expect(summaryInput[0]).toMatchObject({
    callId: 'call-1',
    type: 'function-call-output',
  })
  const { output } = summaryInput[0] as { readonly output: string }
  expect(output.length).toBeLessThan(longOutput.length)
  expect(output).toContain('[Tool output truncated from 20000 characters')
  expect(summaryInput[1]).toEqual({
    content: summaryInstructions,
    role: 'user',
  })
})

test('keeps the newest user messages within a budget', () => {
  const events = [
    ...Array.from({ length: 5 }, (_, index) =>
      createEvent({ text: `old ${index} `.repeat(1000), type: 'user-message' }),
    ),
    createEvent({ text: 'Answer', type: 'assistant-message' }),
    createEvent({ text: 'middle '.repeat(200), type: 'user-message' }),
    createEvent({ text: 'Latest request', type: 'user-message' }),
  ]
  const messages = getRecentUserMessages(events)
  expect(messages).toHaveLength(5)
  expect(messages[0]?.startsWith('old 2 ')).toBe(true)
  expect(messages[0]?.endsWith('…')).toBe(true)
  expect(messages.at(-1)).toBe('Latest request')
  expect(messages.join('').length).toBeLessThanOrEqual(8000)
})

test('creates one fresh user message with the summary and pending messages', () => {
  const attachment = {
    dataUrl: 'data:image/png;base64,aGVsbG8=',
    mimeType: 'image/png',
    name: 'sample.png',
  }
  const compacted = getCompactedInput({
    events: [createEvent({ text: 'Fix the build', type: 'user-message' })],
    input: [
      { callId: 'call-1', output: 'tool output', type: 'function-call-output' },
      {
        attachments: [attachment],
        content: 'User steering update:\nUse npm',
        role: 'user',
      },
    ],
    summary: ' Edited src/a.ts. Build still fails. ',
    workspaceContext: 'Workspace: file:///repo/',
  })
  expect(compacted).toHaveLength(1)
  const [message] = compacted
  expect(message).toMatchObject({ attachments: [attachment], role: 'user' })
  const { content } = message as { readonly content: string }
  expect(
    content.startsWith(
      'Workspace: file:///repo/\n\nSummary of the earlier conversation',
    ),
  ).toBe(true)
  expect(content).toContain('Edited src/a.ts. Build still fails.')
  expect(content).toContain('Recent user messages:\n"Fix the build"')
  expect(content).toContain('Continue the unfinished task from this summary.')
  expect(content.endsWith('User steering update:\nUse npm')).toBe(true)
  expect(content).not.toContain('tool output')
})

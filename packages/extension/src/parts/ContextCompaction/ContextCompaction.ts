/* eslint-disable @typescript-eslint/prefer-readonly-parameter-types */
import type {
  AgentBackend,
  AgentInput,
  AgentInputMessage,
} from '../AgentBackend/AgentBackend.ts'
import type { ChatTaskEvent, ChatTokenUsage } from '../ChatApi/ChatApi.ts'

// Compact once the next request is expected to use this share of the window,
// leaving room for the summary request and the model's reply.
export const compactionThreshold = 0.8

// Used when a model family is unknown, for example OpenRouter or custom models.
export const defaultContextWindow = 128_000

const charsPerToken = 4
const imageTokenEstimate = 1500
const maxSummaryToolOutputChars = 8000
const maxRecentUserMessagesChars = 8000
const maxRecentUserMessageChars = 2000

// Input-token limits by model family. Conservative values keep a margin for
// tool definitions and instructions, which usage reports include.
const contextWindows: readonly (readonly [RegExp, number])[] = [
  [/^(?:claude\/|anthropic\/)/u, 200_000],
  [/^(?:openai\/)?gpt-4\.1/u, 1_000_000],
  [/^(?:openai\/)?gpt-4o/u, 128_000],
  [/^(?:openai\/)?gpt-[56]/u, 272_000],
  [/^(?:openai\/)?o[134](?:-|$)/u, 200_000],
]

export const getContextWindow = (modelId: string): number => {
  const normalized = modelId.toLowerCase()
  for (const [pattern, contextWindow] of contextWindows) {
    if (pattern.test(normalized)) {
      return contextWindow
    }
  }
  return defaultContextWindow
}

const estimateTextTokens = (text: string): number =>
  Math.ceil(text.length / charsPerToken)

export const estimateInputTokens = (input: readonly AgentInput[]): number => {
  let tokens = 0
  for (const item of input) {
    if ('output' in item) {
      tokens +=
        typeof item.output === 'string'
          ? estimateTextTokens(item.output)
          : item.output.length * imageTokenEstimate
    } else {
      tokens +=
        estimateTextTokens(item.content) +
        (item.attachments?.length || 0) * imageTokenEstimate
    }
  }
  return tokens
}

export interface CompactionCheck {
  readonly contextWindow: number
  readonly input: readonly AgentInput[]
  readonly usage: ChatTokenUsage | undefined
}

// The previous response's input and output are replayed or chained into the
// next request, so together with the new input they estimate its size.
export const shouldCompact = ({
  contextWindow,
  input,
  usage,
}: CompactionCheck): boolean => {
  if (!usage) {
    return false
  }
  const expectedTokens =
    usage.inputTokens + usage.outputTokens + estimateInputTokens(input)
  return expectedTokens >= contextWindow * compactionThreshold
}

export const summaryInstructions =
  'The conversation is close to the model context window and will be compacted. Write a summary that lets you continue this conversation without the earlier messages. Include: the user goals and constraints, decisions made, files inspected or changed (with paths), the results of commands and verification, open problems, and the next steps for any unfinished work. Keep exact identifiers, paths and error messages. Do not call tools; reply only with the summary.'

const shortenToolOutput = (output: string): string =>
  output.length > maxSummaryToolOutputChars
    ? `${output.slice(0, maxSummaryToolOutputChars)}\n[Tool output truncated from ${output.length} characters for the summary]`
    : output

// Tool outputs answer calls from the previous response and must be sent before
// any other message. Long outputs are shortened because only the summary needs
// them. Other pending user messages are kept for the compacted request.
export const getSummaryRequestInput = (
  input: readonly AgentInput[],
): readonly AgentInput[] => [
  ...input.flatMap((item): readonly AgentInput[] =>
    'output' in item
      ? [
          {
            ...item,
            output:
              typeof item.output === 'string'
                ? shortenToolOutput(item.output)
                : item.output,
          },
        ]
      : [],
  ),
  { content: summaryInstructions, role: 'user' },
]

const shortenUserMessage = (text: string): string =>
  text.length > maxRecentUserMessageChars
    ? `${text.slice(0, maxRecentUserMessageChars)}…`
    : text

// Keeps the latest user messages verbatim (newest first within a budget) so
// the user's own words survive compaction.
export const getRecentUserMessages = (
  events: readonly ChatTaskEvent[],
): readonly string[] => {
  const messages: string[] = []
  let length = 0
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event?.type !== 'user-message') {
      continue
    }
    const text = shortenUserMessage(event.text)
    if (
      messages.length > 0 &&
      length + text.length > maxRecentUserMessagesChars
    ) {
      break
    }
    messages.unshift(text)
    length += text.length
  }
  return messages
}

export interface CompactedInputOptions {
  readonly events: readonly ChatTaskEvent[]
  // Pending input of the step being compacted. Tool outputs are already part
  // of the summary; other messages (the turn's first message or steering) stay.
  readonly input: readonly AgentInput[]
  readonly summary: string
  // Empty when a pending message already contains the workspace context.
  readonly workspaceContext: string
}

// Builds a single user message so every provider receives a valid, fresh
// conversation: no tool call or tool output from the compacted history remains.
export const getCompactedInput = ({
  events,
  input,
  summary,
  workspaceContext,
}: CompactedInputOptions): readonly AgentInput[] => {
  const pendingMessages = input.filter(
    (item): item is AgentInputMessage => !('output' in item),
  )
  const recentUserMessages = getRecentUserMessages(events)
  const attachments = pendingMessages.flatMap(
    (message) => message.attachments || [],
  )
  const content = [
    workspaceContext,
    `Summary of the earlier conversation (older messages and tool results were compacted to fit the model context window):\n${summary.trim()}`,
    ...(recentUserMessages.length > 0
      ? [
          `Recent user messages:\n${recentUserMessages
            .map((text) => JSON.stringify(text))
            .join('\n')}`,
        ]
      : []),
    // Pending tool outputs (or no new message) mean a step was interrupted.
    pendingMessages.length < input.length || pendingMessages.length === 0
      ? 'Continue the unfinished task from this summary. Inspect current files instead of assuming earlier edits or results.'
      : 'Inspect current files instead of assuming earlier edits or results.',
    ...pendingMessages.map((message) => message.content),
  ]
    .filter(Boolean)
    .join('\n\n')
  return [
    {
      ...(attachments.length > 0 && { attachments }),
      content,
      role: 'user',
    },
  ]
}

export interface CompactOptions {
  readonly backend: AgentBackend
  readonly events: readonly ChatTaskEvent[]
  readonly input: readonly AgentInput[]
  readonly modelId: string
  readonly previousResponseId?: string
  readonly responseHistory?: readonly Readonly<Record<string, unknown>>[]
  readonly signal?: AbortSignal
  readonly usage: ChatTokenUsage | undefined
  readonly workspaceContext: string
}

export interface CompactResult {
  readonly detail: string
  readonly input: readonly AgentInput[]
  readonly summary: string
}

export interface ContextCompactor {
  // Summarizes the chained or replayed history and returns the input for a
  // fresh request. Throws when the summary cannot be created.
  readonly compact: (options: CompactOptions) => Promise<CompactResult>
  readonly getFailureDetail: (error: unknown) => string
  readonly label: string
  readonly shouldCompact: (options: {
    readonly input: readonly AgentInput[]
    readonly modelId: string
    readonly usage: ChatTokenUsage | undefined
  }) => boolean
}

const noop = (): void => {}

export const createContextCompactor = ({
  getContextWindow: getWindow = getContextWindow,
}: {
  readonly getContextWindow?: (modelId: string) => number
} = {}): ContextCompactor => ({
  async compact({
    backend,
    events,
    input,
    modelId,
    previousResponseId,
    responseHistory,
    signal,
    usage,
    workspaceContext,
  }): Promise<CompactResult> {
    const result = await backend.runStep({
      input: getSummaryRequestInput(input),
      modelId,
      onTextDelta: noop,
      ...(previousResponseId && { previousResponseId }),
      ...(responseHistory && { responseHistory }),
      ...(signal && { signal }),
      tools: [],
    })
    const summary = result.text.trim()
    if (!summary || result.toolCalls.length > 0) {
      throw new Error('The model returned no summary')
    }
    const tokens = usage ? usage.inputTokens + usage.outputTokens : 0
    return {
      detail: `Summarized about ${tokens.toLocaleString('en-US')} tokens of earlier conversation.`,
      input: getCompactedInput({ events, input, summary, workspaceContext }),
      summary,
    }
  },
  getFailureDetail(error): string {
    return `Kept the full conversation because summarizing failed: ${error instanceof Error ? error.message : String(error)}`
  },
  label: 'Compacting conversation context',
  shouldCompact({ input, modelId, usage }): boolean {
    return shouldCompact({ contextWindow: getWindow(modelId), input, usage })
  },
})

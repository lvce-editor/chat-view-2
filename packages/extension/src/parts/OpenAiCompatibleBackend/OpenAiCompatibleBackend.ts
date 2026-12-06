// cspell:words ollama lmstudio qwen
/* eslint-disable @typescript-eslint/prefer-readonly-parameter-types */
import type { AgentToolCall } from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import type {
  AgentBackend,
  AgentInput,
  AgentStepOptions,
  AgentStepResult,
} from '../AgentBackend/AgentBackend.ts'
import type { ChatModel, ChatTokenUsage } from '../ChatApi/ChatApi.ts'
import {
  type CustomProvider,
  getCustomModelId,
  parseCustomModelId,
} from '../CustomProviders/CustomProviders.ts'

export interface OpenAiCompatibleBackendOptions {
  readonly fetch?: typeof fetch
  readonly getInstructions: (options: AgentStepOptions) => string
  readonly modelListTimeout?: number
  readonly provider: CustomProvider
}

type HistoryItem = Readonly<Record<string, unknown>>

interface ChatContentPart {
  readonly image_url?: { readonly url: string }
  readonly text?: string
  readonly type: 'image_url' | 'text'
}

interface ChatToolCall {
  readonly function: { readonly arguments: string; readonly name: string }
  readonly id: string
  readonly type: 'function'
}

interface ChatMessage {
  readonly content: string | readonly ChatContentPart[] | null
  readonly role: 'assistant' | 'system' | 'tool' | 'user'
  readonly tool_call_id?: string
  readonly tool_calls?: readonly ChatToolCall[]
}

const maxErrorDetailLength = 300

export class CustomProviderError extends Error {
  readonly code: string

  constructor(message: string, code: string) {
    super(message)
    this.code = code
    this.name = 'CustomProviderError'
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const getOllamaRoot = (baseUrl: string): string =>
  baseUrl.endsWith('/v1') ? baseUrl.slice(0, -'/v1'.length) : baseUrl

const getApiRoot = (provider: CustomProvider): string =>
  provider.kind === 'ollama'
    ? `${getOllamaRoot(provider.baseUrl)}/v1`
    : provider.baseUrl

const getModelListUrl = (provider: CustomProvider): string =>
  provider.kind === 'ollama'
    ? `${getOllamaRoot(provider.baseUrl)}/api/tags`
    : `${provider.baseUrl}/models`

const getRequestHeaders = (
  provider: CustomProvider,
  json: boolean,
): Record<string, string> => ({
  ...(json && { 'Content-Type': 'application/json' }),
  ...provider.headers,
  ...(provider.apiKey &&
    (provider.apiKeyHeader
      ? { [provider.apiKeyHeader]: provider.apiKey }
      : { Authorization: `Bearer ${provider.apiKey}` })),
})

// Never echo credentials that a misbehaving server reflects in an error body.
const redact = (provider: CustomProvider, message: string): string => {
  let result = message
  for (const secret of [provider.apiKey, ...Object.values(provider.headers)]) {
    if (secret && secret.length >= 4) {
      result = result.replaceAll(secret, '[redacted]')
    }
  }
  return result
}

const unreachableHints: Readonly<Record<CustomProvider['kind'], string>> = {
  lmstudio: ' For LM Studio, enable CORS in the local server settings.',
  ollama: ' For Ollama, allow this editor origin with OLLAMA_ORIGINS.',
  'openai-compatible': '',
}

const getUnreachableMessage = (provider: CustomProvider): string => {
  const hint = unreachableHints[provider.kind]
  return `Could not reach ${provider.name} at ${provider.baseUrl}. Check that the server is running and allows requests from Lvce Editor (CORS).${hint}`
}

const isTimeoutError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'TimeoutError'

const sendRequest = async (
  provider: CustomProvider,
  fetchImplementation: typeof fetch,
  url: string,
  init: RequestInit,
  timeout?: number,
): Promise<Response> => {
  try {
    return await fetchImplementation(url, init)
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new CustomProviderError(
        `${provider.name} did not respond within ${Math.round((timeout || 0) / 1000)} seconds.`,
        'E_CUSTOM_PROVIDER_TIMEOUT',
      )
    }
    init.signal?.throwIfAborted()
    if (error instanceof TypeError) {
      throw new CustomProviderError(
        getUnreachableMessage(provider),
        'E_CUSTOM_PROVIDER_UNREACHABLE',
      )
    }
    throw error
  }
}

const readText = async (response: Response): Promise<string> => {
  try {
    return await response.text()
  } catch {
    return ''
  }
}

const getErrorText = (value: unknown): string | undefined => {
  if (typeof value === 'string') {
    return value
  }
  if (isRecord(value) && typeof value.message === 'string') {
    return value.message
  }
  return undefined
}

const readErrorDetail = async (response: Response): Promise<string> => {
  const text = await readText(response)
  try {
    const value: unknown = JSON.parse(text)
    const detail = isRecord(value)
      ? getErrorText(value.error) || getErrorText(value)
      : undefined
    if (detail) {
      return detail
    }
  } catch {
    // Use the plain response text below.
  }
  return text.trim() || response.statusText
}

const createHttpError = async (
  provider: CustomProvider,
  response: Response,
  action: string,
): Promise<CustomProviderError> => {
  const detail = redact(provider, await readErrorDetail(response)).slice(
    0,
    maxErrorDetailLength,
  )
  const authHint =
    response.status === 401 || response.status === 403
      ? ` Check the API key for ${provider.name}.`
      : ''
  const suffix = detail ? `: ${detail}` : ''
  return new CustomProviderError(
    `${provider.name} ${action} failed (${response.status})${suffix}.${authHint}`,
    'E_CUSTOM_PROVIDER_HTTP',
  )
}

const parseModelNames = (
  provider: CustomProvider,
  value: unknown,
): readonly string[] => {
  if (!isRecord(value)) {
    return []
  }
  const items: unknown = Array.isArray(value.data) ? value.data : value.models
  if (!Array.isArray(items)) {
    return []
  }
  return items.flatMap((item: unknown): readonly string[] => {
    if (!isRecord(item)) {
      return []
    }
    const name =
      provider.kind === 'ollama'
        ? (item.model ?? item.name)
        : (item.id ?? item.name)
    return typeof name === 'string' && name ? [name] : []
  })
}

const toModel = (provider: CustomProvider, model: string): ChatModel => ({
  available: true,
  id: getCustomModelId(provider.id, model),
  label: `${model} · ${provider.name}`,
  planEligible: true,
})

const getText = (value: unknown): string => {
  if (typeof value === 'string') {
    return value
  }
  if (!Array.isArray(value)) {
    return ''
  }
  return value
    .map((part: unknown) =>
      isRecord(part) && typeof part.text === 'string' ? part.text : '',
    )
    .filter(Boolean)
    .join('\n')
}

const getImageUrls = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? value.flatMap((part: unknown): readonly string[] =>
        isRecord(part) &&
        part.type === 'input_image' &&
        typeof part.image_url === 'string'
          ? [part.image_url]
          : [],
      )
    : []

const toContent = (value: unknown): readonly ChatContentPart[] => {
  const text = getText(value)
  return [
    ...(text ? [{ text, type: 'text' as const }] : []),
    ...getImageUrls(value).map((url) => ({
      image_url: { url },
      type: 'image_url' as const,
    })),
  ]
}

// Plain text keeps text-only messages compatible with every chat server.
const toUserContent = (value: unknown): ChatMessage['content'] =>
  getImageUrls(value).length > 0 ? toContent(value) : getText(value)

const toToolCall = (item: HistoryItem): ChatToolCall => ({
  function: {
    arguments: typeof item.arguments === 'string' ? item.arguments : '{}',
    name: typeof item.name === 'string' ? item.name : '',
  },
  id: typeof item.call_id === 'string' ? item.call_id : '',
  type: 'function',
})

const toToolMessage = (item: HistoryItem): ChatMessage => {
  const text = getText(item.output)
  const fallback =
    getImageUrls(item.output).length > 0 ? 'The tool returned images.' : ''
  return {
    content: text || fallback,
    role: 'tool',
    tool_call_id: typeof item.call_id === 'string' ? item.call_id : '',
  }
}

const toRoleMessage = (item: HistoryItem): ChatMessage | undefined => {
  switch (item.role) {
    case 'assistant': {
      const text = getText(item.content)
      return text ? { content: text, role: 'assistant' } : undefined
    }
    case 'developer':
    case 'system':
      return { content: getText(item.content), role: 'system' }
    case 'user':
      return { content: toUserContent(item.content), role: 'user' }
    default:
      return undefined
  }
}

// Images from tool results must follow all tool messages of one turn.
const createToolImagesMessage = (images: readonly string[]): ChatMessage => ({
  content: [
    { text: 'Images returned by the previous tool calls:', type: 'text' },
    ...images.map((url) => ({
      image_url: { url },
      type: 'image_url' as const,
    })),
  ],
  role: 'user',
})

const appendToolCall = (
  messages: ChatMessage[],
  toolCall: ChatToolCall,
): void => {
  const last = messages.at(-1)
  if (last?.role === 'assistant') {
    messages[messages.length - 1] = {
      ...last,
      tool_calls: [...(last.tool_calls || []), toolCall],
    }
    return
  }
  messages.push({ content: null, role: 'assistant', tool_calls: [toolCall] })
}

// Conversation history uses the same Responses item format as other
// locally stored histories, so switching models keeps one format.
export const toChatMessages = (
  items: readonly HistoryItem[],
): readonly ChatMessage[] => {
  const messages: ChatMessage[] = []
  let pendingImages: readonly string[] = []
  for (const item of items) {
    if (item.type === 'function_call_output') {
      pendingImages = [...pendingImages, ...getImageUrls(item.output)]
      messages.push(toToolMessage(item))
      continue
    }
    if (pendingImages.length > 0) {
      messages.push(createToolImagesMessage(pendingImages))
      pendingImages = []
    }
    if (item.type === 'function_call') {
      appendToolCall(messages, toToolCall(item))
      continue
    }
    // Reasoning, web search and other provider-specific items have no
    // chat/completions equivalent.
    const message =
      item.type === undefined || item.type === 'message'
        ? toRoleMessage(item)
        : undefined
    if (message) {
      messages.push(message)
    }
  }
  if (pendingImages.length > 0) {
    messages.push(createToolImagesMessage(pendingImages))
  }
  return messages
}

const mapInput = (input: AgentInput): HistoryItem => {
  if ('output' in input) {
    return {
      call_id: input.callId,
      output: input.output,
      type: 'function_call_output',
    }
  }
  return {
    content: [
      { text: input.content, type: 'input_text' },
      ...(input.attachments || []).map((attachment) => ({
        detail: 'auto',
        image_url: attachment.dataUrl,
        type: 'input_image',
      })),
    ],
    role: input.role,
  }
}

interface MutableToolCall {
  arguments: string
  callId: string
  name: string
}

interface StreamState {
  text: string
  readonly toolCalls: MutableToolCall[]
  usage?: ChatTokenUsage | undefined
}

const parseUsage = (value: unknown): ChatTokenUsage | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  const inputTokens = value.prompt_tokens
  const outputTokens = value.completion_tokens
  return typeof inputTokens === 'number' && typeof outputTokens === 'number'
    ? { inputTokens, outputTokens }
    : undefined
}

const applyToolCallDelta = (accumulator: StreamState, value: unknown): void => {
  if (!Array.isArray(value)) {
    return
  }
  for (const delta of value as readonly unknown[]) {
    if (!isRecord(delta)) {
      continue
    }
    const index =
      typeof delta.index === 'number'
        ? delta.index
        : accumulator.toolCalls.length
    const call = (accumulator.toolCalls[index] ||= {
      arguments: '',
      callId: '',
      name: '',
    })
    if (typeof delta.id === 'string' && delta.id) {
      call.callId = delta.id
    }
    const fn = isRecord(delta.function) ? delta.function : undefined
    if (typeof fn?.name === 'string') {
      call.name += fn.name
    }
    if (typeof fn?.arguments === 'string') {
      call.arguments += fn.arguments
    }
  }
}

const applyChunk = async (
  provider: CustomProvider,
  accumulator: StreamState,
  chunk: unknown,
  onTextDelta: AgentStepOptions['onTextDelta'],
): Promise<void> => {
  if (!isRecord(chunk)) {
    return
  }
  if (chunk.error !== undefined) {
    const message = getErrorText(chunk.error) || 'Unknown error'
    throw new CustomProviderError(
      `${provider.name} returned an error: ${redact(provider, message).slice(0, maxErrorDetailLength)}`,
      'E_CUSTOM_PROVIDER_STREAM',
    )
  }
  accumulator.usage = parseUsage(chunk.usage) || accumulator.usage
  const choice: unknown = Array.isArray(chunk.choices)
    ? chunk.choices[0]
    : undefined
  if (!isRecord(choice)) {
    return
  }
  // Non-streaming responses use `message`; streaming chunks use `delta`.
  const delta: unknown = choice.delta ?? choice.message
  if (!isRecord(delta)) {
    return
  }
  if (typeof delta.content === 'string' && delta.content) {
    accumulator.text += delta.content
    await onTextDelta(delta.content)
  }
  applyToolCallDelta(accumulator, delta.tool_calls)
}

const readStream = async (
  provider: CustomProvider,
  response: Response,
  accumulator: StreamState,
  onTextDelta: AgentStepOptions['onTextDelta'],
): Promise<void> => {
  if (!response.body) {
    return
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  const handleLine = async (line: string): Promise<boolean> => {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) {
      return false
    }
    const data = trimmed.slice('data:'.length).trim()
    if (data === '[DONE]') {
      return true
    }
    let chunk: unknown
    try {
      chunk = JSON.parse(data)
    } catch {
      throw new CustomProviderError(
        `${provider.name} returned an invalid streaming response.`,
        'E_CUSTOM_PROVIDER_BAD_RESPONSE',
      )
    }
    await applyChunk(provider, accumulator, chunk, onTextDelta)
    return false
  }
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      buffer += value
      let newline = buffer.indexOf('\n')
      while (newline !== -1) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        if (await handleLine(line)) {
          return
        }
        newline = buffer.indexOf('\n')
      }
    }
    await handleLine(buffer)
  } finally {
    reader.releaseLock()
  }
}

const createToolCallId = (index: number): string =>
  `call_${crypto.randomUUID().replaceAll('-', '')}_${index}`

const toAssistantHistory = (
  text: string,
  toolCalls: readonly AgentToolCall[],
): readonly HistoryItem[] => [
  ...(text
    ? [
        {
          content: [{ text, type: 'output_text' }],
          role: 'assistant',
          type: 'message',
        },
      ]
    : []),
  ...toolCalls.map((call) => ({
    arguments: call.arguments,
    call_id: call.callId,
    name: call.name,
    type: 'function_call',
  })),
]

export const createOpenAiCompatibleBackend = ({
  fetch: fetchImplementation = globalThis.fetch,
  getInstructions,
  modelListTimeout = 5000,
  provider,
}: OpenAiCompatibleBackendOptions): AgentBackend => ({
  async listModels(): Promise<readonly ChatModel[]> {
    if (provider.models) {
      return provider.models.map((model) => toModel(provider, model))
    }
    const response = await sendRequest(
      provider,
      fetchImplementation,
      getModelListUrl(provider),
      {
        headers: getRequestHeaders(provider, false),
        signal: AbortSignal.timeout(modelListTimeout),
      },
      modelListTimeout,
    )
    if (!response.ok) {
      throw await createHttpError(provider, response, 'model list request')
    }
    let value: unknown
    try {
      value = await response.json()
    } catch {
      throw new CustomProviderError(
        `${provider.name} returned an invalid model list.`,
        'E_CUSTOM_PROVIDER_BAD_RESPONSE',
      )
    }
    const names = parseModelNames(provider, value)
    if (names.length === 0) {
      throw new CustomProviderError(
        `${provider.name} returned no models.`,
        'E_CUSTOM_PROVIDER_NO_MODELS',
      )
    }
    return names.map((model) => toModel(provider, model))
  },
  async runStep(options): Promise<AgentStepResult> {
    const parsed = parseCustomModelId(options.modelId)
    if (!parsed || parsed.providerId !== provider.id) {
      throw new CustomProviderError(
        `The model ${options.modelId} does not belong to ${provider.name}.`,
        'E_CUSTOM_PROVIDER_MODEL',
      )
    }
    if (options.previousResponseId && !options.responseHistory) {
      throw new CustomProviderError(
        `${provider.name} cannot continue a conversation stored by another backend. Start a new chat.`,
        'E_CUSTOM_PROVIDER_HISTORY',
      )
    }
    const conversation = [
      ...(options.responseHistory || []),
      ...options.input.map(mapInput),
    ]
    const response = await sendRequest(
      provider,
      fetchImplementation,
      `${getApiRoot(provider)}/chat/completions`,
      {
        body: JSON.stringify({
          messages: [
            { content: getInstructions(options), role: 'system' },
            ...toChatMessages(conversation),
          ],
          model: parsed.model,
          stream: true,
          stream_options: { include_usage: true },
          ...(options.tools.length > 0 && {
            tools: options.tools.map((tool) => ({
              function: {
                description: tool.description,
                name: tool.name,
                parameters: tool.inputSchema,
              },
              type: 'function',
            })),
          }),
        }),
        headers: getRequestHeaders(provider, true),
        method: 'POST',
        ...(options.signal && { signal: options.signal }),
      },
    )
    if (!response.ok) {
      throw await createHttpError(provider, response, 'request')
    }
    const accumulator: StreamState = { text: '', toolCalls: [] }
    const contentType = response.headers.get('content-type') || ''
    if (contentType.includes('application/json')) {
      await applyChunk(
        provider,
        accumulator,
        await response.json(),
        options.onTextDelta,
      )
    } else {
      await readStream(provider, response, accumulator, options.onTextDelta)
    }
    const toolCalls = accumulator.toolCalls
      .filter((call) => call.name)
      .map((call, index) => ({
        arguments: call.arguments || '{}',
        callId: call.callId || createToolCallId(index),
        name: call.name,
      }))
    return {
      responseHistory: [
        ...conversation,
        ...toAssistantHistory(accumulator.text, toolCalls),
      ],
      // Direct providers keep history locally; there is no server response id.
      responseId: '',
      text: accumulator.text,
      toolCalls,
      usage: accumulator.usage,
    }
  },
})

// cspell:words ollama lmstudio qwen
/* eslint-disable @typescript-eslint/prefer-readonly-parameter-types */
import type { AgentToolHost } from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import { expect, jest, test } from '@jest/globals'
import type { AgentStepOptions } from '../src/parts/AgentBackend/AgentBackend.ts'
import type { ChatTraceMessage } from '../src/parts/ChatApi/ChatApi.ts'
import type { CustomProvider } from '../src/parts/CustomProviders/CustomProviders.ts'
import { createAgentChatApi } from '../src/parts/AgentChatApi/AgentChatApi.ts'
import {
  createOpenAiCompatibleBackend,
  toChatMessages,
} from '../src/parts/OpenAiCompatibleBackend/OpenAiCompatibleBackend.ts'
import { createProviderRoutingBackend } from '../src/parts/ProviderRoutingBackend/ProviderRoutingBackend.ts'
import { createMemoryTaskStore } from '../src/parts/TaskStore/TaskStore.ts'

const apiKey = 'sk-test-secret-key-123'

const provider: CustomProvider = {
  apiKey,
  baseUrl: 'https://api.example.com/v1',
  headers: { 'X-Team': 'editor' },
  id: 'example',
  kind: 'openai-compatible',
  name: 'Example AI',
}

const getInstructions = (): string => 'System instructions'

const createSse = (chunks: readonly unknown[]): Response => {
  const body = chunks
    .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
    .join('')
  return new Response(`${body}data: [DONE]\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

const createStepOptions = (
  overrides: Partial<AgentStepOptions> = {},
): AgentStepOptions => ({
  input: [{ content: 'Hello', role: 'user' }],
  modelId: 'custom/example/coder-1',
  onTextDelta: (): void => {},
  tools: [],
  ...overrides,
})

const getRequest = (
  fetchMock: jest.Mock<typeof fetch>,
  index = 0,
): { readonly body: Record<string, unknown>; readonly init: RequestInit } => {
  const init = fetchMock.mock.calls[index]?.[1] || {}
  return {
    body: typeof init.body === 'string' ? JSON.parse(init.body) : {},
    init,
  }
}

test('lists models from an OpenAI-compatible /models endpoint', async () => {
  const fetchMock = jest.fn<typeof fetch>(async () =>
    Response.json({ data: [{ id: 'coder-1' }, { id: 'coder-2' }] }),
  )
  const backend = createOpenAiCompatibleBackend({
    fetch: fetchMock,
    getInstructions,
    provider,
  })

  await expect(backend.listModels()).resolves.toEqual([
    {
      available: true,
      id: 'custom/example/coder-1',
      label: 'coder-1 · Example AI',
      planEligible: true,
    },
    {
      available: true,
      id: 'custom/example/coder-2',
      label: 'coder-2 · Example AI',
      planEligible: true,
    },
  ])
  expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.example.com/v1/models')
  expect(getRequest(fetchMock).init.headers).toEqual({
    Authorization: `Bearer ${apiKey}`,
    'X-Team': 'editor',
  })
})

test('lists local Ollama models from /api/tags', async () => {
  const fetchMock = jest.fn<typeof fetch>(async () =>
    Response.json({
      models: [{ model: 'llama3.2:latest', name: 'llama3.2:latest' }],
    }),
  )
  const backend = createOpenAiCompatibleBackend({
    fetch: fetchMock,
    getInstructions,
    provider: {
      baseUrl: 'http://localhost:11434',
      headers: {},
      id: 'ollama',
      kind: 'ollama',
      name: 'Ollama',
    },
  })

  await expect(backend.listModels()).resolves.toEqual([
    {
      available: true,
      id: 'custom/ollama/llama3.2:latest',
      label: 'llama3.2:latest · Ollama',
      planEligible: true,
    },
  ])
  expect(fetchMock.mock.calls[0]?.[0]).toBe('http://localhost:11434/api/tags')
  expect(getRequest(fetchMock).init.headers).toEqual({})
})

test('lists LM Studio models from its OpenAI-compatible endpoint', async () => {
  const fetchMock = jest.fn<typeof fetch>(async () =>
    Response.json({ data: [{ id: 'qwen2.5-coder-7b', object: 'model' }] }),
  )
  const backend = createOpenAiCompatibleBackend({
    fetch: fetchMock,
    getInstructions,
    provider: {
      baseUrl: 'http://localhost:1234/v1',
      headers: {},
      id: 'lmstudio',
      kind: 'lmstudio',
      name: 'LM Studio',
    },
  })

  await expect(backend.listModels()).resolves.toEqual([
    expect.objectContaining({ id: 'custom/lmstudio/qwen2.5-coder-7b' }),
  ])
  expect(fetchMock.mock.calls[0]?.[0]).toBe('http://localhost:1234/v1/models')
})

test('uses configured models without requesting a model list', async () => {
  const fetchMock = jest.fn<typeof fetch>()
  const backend = createOpenAiCompatibleBackend({
    fetch: fetchMock,
    getInstructions,
    provider: { ...provider, models: ['fixed-model'] },
  })

  await expect(backend.listModels()).resolves.toEqual([
    expect.objectContaining({ id: 'custom/example/fixed-model' }),
  ])
  expect(fetchMock).not.toHaveBeenCalled()
})

test('explains unreachable local providers and CORS', async () => {
  const backend = createOpenAiCompatibleBackend({
    fetch: jest.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch')
    }),
    getInstructions,
    provider: {
      baseUrl: 'http://localhost:11434',
      headers: {},
      id: 'ollama',
      kind: 'ollama',
      name: 'Ollama',
    },
  })

  await expect(backend.listModels()).rejects.toThrow(
    'Could not reach Ollama at http://localhost:11434. Check that the server is running and allows requests from Lvce Editor (CORS). For Ollama, allow this editor origin with OLLAMA_ORIGINS.',
  )
})

test('reports model list timeouts', async () => {
  const backend = createOpenAiCompatibleBackend({
    fetch: jest.fn<typeof fetch>(async () => {
      throw new DOMException('timed out', 'TimeoutError')
    }),
    getInstructions,
    modelListTimeout: 3000,
    provider,
  })

  await expect(backend.listModels()).rejects.toThrow(
    'Example AI did not respond within 3 seconds.',
  )
})

test('reports rejected keys without echoing the key', async () => {
  const backend = createOpenAiCompatibleBackend({
    fetch: jest.fn<typeof fetch>(async () =>
      Response.json(
        { error: { message: `Incorrect API key provided: ${apiKey}` } },
        { status: 401 },
      ),
    ),
    getInstructions,
    provider,
  })

  let message = ''
  try {
    await backend.listModels()
  } catch (error) {
    message = error instanceof Error ? error.message : String(error)
  }

  expect(message).toBe(
    'Example AI model list request failed (401): Incorrect API key provided: [redacted]. Check the API key for Example AI.',
  )
  expect(message).not.toContain(apiKey)
})

test('streams text and tool calls from chat completions', async () => {
  const fetchMock = jest.fn<typeof fetch>(async () =>
    createSse([
      { choices: [{ delta: { content: 'Let me ', role: 'assistant' } }] },
      { choices: [{ delta: { content: 'check.' } }] },
      {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  function: { arguments: '{"uri":', name: 'read_file' },
                  id: 'call-1',
                  index: 0,
                  type: 'function',
                },
              ],
            },
          },
        ],
      },
      {
        choices: [
          {
            delta: {
              tool_calls: [{ function: { arguments: '"a.ts"}' }, index: 0 }],
            },
          },
        ],
      },
      { choices: [], usage: { completion_tokens: 7, prompt_tokens: 11 } },
    ]),
  )
  const deltas: string[] = []
  const backend = createOpenAiCompatibleBackend({
    fetch: fetchMock,
    getInstructions,
    provider: { ...provider, apiKeyHeader: 'api-key' },
  })

  const result = await backend.runStep(
    createStepOptions({
      onTextDelta(delta) {
        deltas.push(delta)
      },
      tools: [
        {
          description: 'Read a file',
          inputSchema: { type: 'object' },
          name: 'read_file',
        },
      ],
    }),
  )

  expect(fetchMock.mock.calls[0]?.[0]).toBe(
    'https://api.example.com/v1/chat/completions',
  )
  const { body, init } = getRequest(fetchMock)
  expect(init.headers).toEqual({
    'api-key': apiKey,
    'Content-Type': 'application/json',
    'X-Team': 'editor',
  })
  expect(body).toEqual({
    messages: [
      { content: 'System instructions', role: 'system' },
      { content: 'Hello', role: 'user' },
    ],
    model: 'coder-1',
    stream: true,
    stream_options: { include_usage: true },
    tools: [
      {
        function: {
          description: 'Read a file',
          name: 'read_file',
          parameters: { type: 'object' },
        },
        type: 'function',
      },
    ],
  })
  expect(deltas).toEqual(['Let me ', 'check.'])
  expect(result).toEqual({
    responseHistory: [
      { content: [{ text: 'Hello', type: 'input_text' }], role: 'user' },
      {
        content: [{ text: 'Let me check.', type: 'output_text' }],
        role: 'assistant',
        type: 'message',
      },
      {
        arguments: '{"uri":"a.ts"}',
        call_id: 'call-1',
        name: 'read_file',
        type: 'function_call',
      },
    ],
    responseId: '',
    text: 'Let me check.',
    toolCalls: [
      { arguments: '{"uri":"a.ts"}', callId: 'call-1', name: 'read_file' },
    ],
    usage: { inputTokens: 11, outputTokens: 7 },
  })
})

test('sends Ollama chats to its OpenAI-compatible endpoint', async () => {
  const fetchMock = jest.fn<typeof fetch>(async () =>
    Response.json({
      choices: [{ message: { content: 'Local reply', role: 'assistant' } }],
    }),
  )
  const backend = createOpenAiCompatibleBackend({
    fetch: fetchMock,
    getInstructions,
    provider: {
      baseUrl: 'http://localhost:11434/v1',
      headers: {},
      id: 'ollama',
      kind: 'ollama',
      name: 'Ollama',
    },
  })

  const result = await backend.runStep(
    createStepOptions({ modelId: 'custom/ollama/llama3.2:latest' }),
  )

  expect(fetchMock.mock.calls[0]?.[0]).toBe(
    'http://localhost:11434/v1/chat/completions',
  )
  expect(getRequest(fetchMock).body.model).toBe('llama3.2:latest')
  expect(result.text).toBe('Local reply')
})

test('replays stored history, tool results and images as chat messages', () => {
  expect(
    toChatMessages([
      {
        content: [
          { text: 'Describe', type: 'input_text' },
          { image_url: 'data:image/png;base64,AA==', type: 'input_image' },
        ],
        role: 'user',
      },
      { summary: [], type: 'reasoning' },
      {
        content: [{ text: 'Looking', type: 'output_text' }],
        role: 'assistant',
        type: 'message',
      },
      {
        arguments: '{}',
        call_id: 'call-1',
        name: 'screenshot',
        type: 'function_call',
      },
      {
        arguments: '{}',
        call_id: 'call-2',
        name: 'read_file',
        type: 'function_call',
      },
      {
        call_id: 'call-1',
        output: [
          {
            detail: 'original',
            image_url: 'data:image/png;base64,BB==',
            type: 'input_image',
          },
        ],
        type: 'function_call_output',
      },
      { call_id: 'call-2', output: 'file text', type: 'function_call_output' },
      { content: 'Thanks', role: 'user' },
    ]),
  ).toEqual([
    {
      content: [
        { text: 'Describe', type: 'text' },
        { image_url: { url: 'data:image/png;base64,AA==' }, type: 'image_url' },
      ],
      role: 'user',
    },
    {
      content: 'Looking',
      role: 'assistant',
      tool_calls: [
        {
          function: { arguments: '{}', name: 'screenshot' },
          id: 'call-1',
          type: 'function',
        },
        {
          function: { arguments: '{}', name: 'read_file' },
          id: 'call-2',
          type: 'function',
        },
      ],
    },
    {
      content: 'The tool returned images.',
      role: 'tool',
      tool_call_id: 'call-1',
    },
    { content: 'file text', role: 'tool', tool_call_id: 'call-2' },
    {
      content: [
        { text: 'Images returned by the previous tool calls:', type: 'text' },
        { image_url: { url: 'data:image/png;base64,BB==' }, type: 'image_url' },
      ],
      role: 'user',
    },
    { content: 'Thanks', role: 'user' },
  ])
})

test('refuses to continue a conversation stored only on the Lvce backend', async () => {
  const fetchMock = jest.fn<typeof fetch>()
  const backend = createOpenAiCompatibleBackend({
    fetch: fetchMock,
    getInstructions,
    provider,
  })

  await expect(
    backend.runStep(createStepOptions({ previousResponseId: 'resp_1' })),
  ).rejects.toThrow(
    'Example AI cannot continue a conversation stored by another backend. Start a new chat.',
  )
  expect(fetchMock).not.toHaveBeenCalled()
})

test('reports streamed provider errors', async () => {
  const backend = createOpenAiCompatibleBackend({
    fetch: jest.fn<typeof fetch>(async () =>
      createSse([{ error: { message: 'model overloaded' } }]),
    ),
    getInstructions,
    provider,
  })

  await expect(backend.runStep(createStepOptions())).rejects.toThrow(
    'Example AI returned an error: model overloaded',
  )
})

test('propagates aborts instead of reporting an unreachable provider', async () => {
  const controller = new AbortController()
  controller.abort()
  const backend = createOpenAiCompatibleBackend({
    fetch: jest.fn<typeof fetch>(async () => {
      throw new TypeError('aborted')
    }),
    getInstructions,
    provider,
  })

  await expect(
    backend.runStep(createStepOptions({ signal: controller.signal })),
  ).rejects.toMatchObject({ name: 'AbortError' })
})

test('keeps the API key out of stored chats and traces', async () => {
  const fetchMock = jest
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      createSse([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    function: { arguments: '{}', name: 'list_files' },
                    id: 'call-1',
                    index: 0,
                  },
                ],
              },
            },
          ],
        },
      ]),
    )
    .mockResolvedValueOnce(
      createSse([{ choices: [{ delta: { content: 'Done.' } }] }]),
    )
    .mockResolvedValueOnce(
      createSse([{ choices: [{ delta: { content: 'You are welcome.' } }] }]),
    )
  const generateTitle = jest.fn(async () => 'Title')
  const backend = createProviderRoutingBackend(
    {
      generateTitle,
      async listModels() {
        return []
      },
      async runStep() {
        throw new Error('Lvce backend must not be used')
      },
    },
    [
      {
        backend: createOpenAiCompatibleBackend({
          fetch: fetchMock,
          getInstructions,
          provider,
        }),
        provider,
      },
    ],
  )
  const toolHost: AgentToolHost = {
    beginTurn() {},
    async execute() {
      return { content: 'a.ts', isError: false }
    },
    getChangedFiles() {
      return []
    },
    getDefinitions() {
      return [
        {
          description: 'List files',
          inputSchema: { type: 'object' },
          name: 'list_files',
        },
      ]
    },
    async getWorkspaceContext() {
      return 'Workspace: memfs:///repo/'
    },
    async revert() {
      return []
    },
  }
  const store = createMemoryTaskStore()
  const trace: ChatTraceMessage[] = []
  const api = createAgentChatApi({
    backend,
    store,
    titleModelId: 'gpt-6-luna',
    toolHost,
  })

  const task = await api.createTask(
    'List the files',
    'custom/example/coder-1',
    {
      onTrace(message) {
        trace.push(message)
      },
    },
  )
  const followUp = await api.sendMessage(task, 'Thanks')

  expect(task.status).toBe('completed')
  expect(followUp.status).toBe('completed')
  expect(fetchMock).toHaveBeenCalledTimes(3)
  // The follow-up replays the locally stored history.
  expect(getRequest(fetchMock, 2).body.messages).toEqual(
    expect.arrayContaining([
      { content: 'a.ts', role: 'tool', tool_call_id: 'call-1' },
      { content: 'Done.', role: 'assistant' },
    ]),
  )
  expect(generateTitle).not.toHaveBeenCalled()
  const stored = await store.list(10)
  expect(stored).toHaveLength(1)
  expect(JSON.stringify(stored)).not.toContain(apiKey)
  expect(JSON.stringify(await store.get(task.id))).not.toContain(apiKey)
  expect(JSON.stringify(trace)).not.toContain(apiKey)
})

/* eslint-disable @typescript-eslint/prefer-readonly-parameter-types */
// cspell:words titlte
import { afterEach, expect, jest, test } from '@jest/globals'
import { createResponsesBackend } from '../src/parts/ResponsesBackend/ResponsesBackend.ts'

afterEach(() => {
  jest.useRealTimers()
})

class MockResponsesWebSocket {
  onclose: ((event: CloseEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null
  onopen: ((event: Event) => void) | null = null
  readyState = 0
  readonly sent: string[] = []

  close(): void {
    this.readyState = 3
  }

  failConnection(): void {
    this.onerror?.(new Event('error'))
  }

  open(): void {
    this.readyState = 1
    this.onopen?.(new Event('open'))
  }

  receive(value: unknown): void {
    this.onmessage?.({ data: JSON.stringify(value) } as MessageEvent<string>)
  }

  send(data: string): void {
    this.sent.push(data)
  }
}

test('loads only OpenAI models from the authenticated catalog', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(
    Response.json(
      {
        models: [
          { id: 'gpt-test', label: 'GPT Test', provider: 'openai' },
          { id: 'other-test', label: 'Other', provider: 'other' },
        ],
      },
      { status: 200 },
    ),
  )
  const backend = createResponsesBackend({
    accessToken: 'token',
    baseUrl: 'https://backend.example.com/',
    fetch: fetchMock,
  })

  await expect(backend.listModels()).resolves.toStrictEqual([
    {
      available: true,
      id: 'gpt-test',
      label: 'GPT Test',
      planEligible: true,
    },
  ])
  expect(fetchMock).toHaveBeenCalledWith(
    'https://backend.example.com/api/v1/models',
    expect.objectContaining({
      credentials: 'include',
      headers: expect.objectContaining({ Authorization: 'Bearer token' }),
    }),
  )
})

test('does not duplicate the API prefix when the backend URL includes it', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(Response.json({ models: [{ id: 'gpt-test', provider: 'openai' }] }))
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com/api/',
    fetch: fetchMock,
  })

  await backend.listModels()

  expect(fetchMock).toHaveBeenCalledWith('https://backend.example.com/api/v1/models', expect.anything())
})

test('instructs the assistant to answer questions without requiring a workspace', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      error: null,
      id: 'response-1',
      object: 'response',
      output: [
        {
          content: [{ text: 'JSON is a data format.', type: 'output_text' }],
          role: 'assistant',
          status: 'completed',
          type: 'message',
        },
      ],
      status: 'completed',
    }),
  )
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await backend.runStep({
    input: [
      {
        content: `Workspace context is unavailable: Workspace access is unavailable
Answer general questions without workspace access. Workspace tools require an open workspace.

User task:
whats json`,
        role: 'user',
      },
    ],
    modelId: 'gpt-test',
    onTextDelta() {},
    tools: [],
  })

  const requestBody = fetchMock.mock.calls[0]?.[1]?.body
  if (typeof requestBody !== 'string') {
    throw new TypeError('Expected a JSON request body')
  }
  const request = JSON.parse(requestBody) as Readonly<{
    readonly input: readonly Readonly<{
      readonly content: readonly Readonly<{ readonly text: string }>[]
    }>[]
    readonly instructions: string
  }>
  expect(request.instructions).toContain('Answer general questions directly.')
  expect(request.instructions).toContain('continue with requests that do not need workspace access')
  expect(request.input[0]?.content[0]?.text).toContain('Answer general questions without workspace access.')
})

test('generates a title with the selected model, a single message, and no tools', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      id: 'response-title',
      output: [
        {
          content: [{ text: 'Fix Chat Title Typos', type: 'output_text' }],
          role: 'assistant',
          type: 'message',
        },
      ],
    }),
  )
  const backend = createResponsesBackend({
    accessToken: 'editor-token',
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
    openAiWebSearch: true,
    responseMethod: 'websocket',
  })

  await expect(backend.generateTitle?.('fix typo in chat titlte', 'gpt-5.6-luna')).resolves.toBe('Fix Chat Title Typos')

  const requestBody = fetchMock.mock.calls[0]?.[1]?.body
  if (typeof requestBody !== 'string') {
    throw new TypeError('Expected a JSON request body')
  }
  const request = JSON.parse(requestBody) as Readonly<{
    readonly input: readonly Readonly<Record<string, unknown>>[]
    readonly instructions: string
    readonly max_output_tokens: number
    readonly model: string
    readonly tools: readonly unknown[]
  }>
  expect(request).toMatchObject({
    input: [
      {
        content: [{ text: 'fix typo in chat titlte', type: 'input_text' }],
        role: 'user',
      },
    ],
    max_output_tokens: 40,
    model: 'gpt-5.6-luna',
    store: false,
    tools: [],
  })
  expect(request.instructions).toContain('Return only the title')
  expect(request.instructions).toContain('Preserve its main subject and intent')
  expect(request.instructions).toContain('“image of a cat” as “Cat image”')
  expect(fetchMock.mock.calls[0]?.[1]?.headers).toStrictEqual(expect.objectContaining({ Authorization: 'Bearer editor-token' }))
})

test('rejects title response tool calls without running them', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      id: 'response-title-tool',
      output: [
        {
          arguments: '{}',
          call_id: 'call-1',
          name: 'run_command',
          type: 'function_call',
        },
      ],
    }),
  )
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await expect(backend.generateTitle?.('hello', 'gpt-6-luna')).rejects.toThrow('unexpected tool call')
})

test('sends image attachments with their MIME-aware data URLs', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      id: 'response-image',
      output: [],
      status: 'completed',
    }),
  )
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })
  const dataUrl = 'data:image/png;base64,aGVsbG8='

  await backend.runStep({
    input: [
      {
        attachments: [{ dataUrl, mimeType: 'image/png', name: 'sample.png' }],
        content: 'What is in this image?',
        role: 'user',
      },
    ],
    modelId: 'gpt-test',
    onTextDelta() {},
    tools: [],
  })

  const requestBody = fetchMock.mock.calls[0]?.[1]?.body
  if (typeof requestBody !== 'string') {
    throw new TypeError('Expected a JSON request body')
  }
  const request = JSON.parse(requestBody) as {
    input: readonly { content: readonly Readonly<Record<string, unknown>>[] }[]
  }
  expect(request.input[0]?.content).toStrictEqual([
    { text: 'What is in this image?', type: 'input_text' },
    { detail: 'auto', image_url: dataUrl, type: 'input_image' },
  ])
})

test('enables OpenAI web search by default and omits it when disabled', async () => {
  for (const [openAiWebSearch, modelId, expectedTools] of [
    [true, 'gpt-5-test', [{ type: 'web_search' }]],
    [false, 'gpt-5-test', []],
    [true, 'openrouter/anthropic/claude', []],
  ] as const) {
    const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'response-search', output: [] }))
    const backend = createResponsesBackend({
      baseUrl: 'https://backend.example.com',
      fetch: fetchMock,
      openAiWebSearch,
    })

    await backend.runStep({
      input: [{ content: 'What is current?', role: 'user' }],
      modelId,
      onTextDelta() {},
      tools: [
        {
          description: 'Read a file.',
          inputSchema: { properties: {}, type: 'object' },
          name: 'read_file',
        },
      ],
    })

    const body = fetchMock.mock.calls[0]?.[1]?.body
    if (typeof body !== 'string') {
      throw new TypeError('Expected a JSON request body')
    }
    const request = JSON.parse(body) as {
      readonly tools: readonly Readonly<Record<string, unknown>>[]
    }
    expect(request.tools).toStrictEqual([
      {
        description: 'Read a file.',
        name: 'read_file',
        parameters: { properties: {}, type: 'object' },
        type: 'function',
      },
      ...expectedTools,
    ])
  }
})

test('uses the backend message when loading models is unauthorized', async () => {
  const fetchMock = jest
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ error: { message: 'Your session expired. Please log in again.' } }, { status: 401 }))
  const backend = createResponsesBackend({
    accessToken: 'expired-token',
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await expect(backend.listModels()).rejects.toThrow(
    'Could not load models: the server rejected the access token (Your session expired. Please log in again)',
  )
})

const createRejectingBackend = (code: string): ReturnType<typeof createResponsesBackend> =>
  createResponsesBackend({
    accessToken: 'token',
    baseUrl: 'https://backend.example.com',
    fetch: jest.fn<typeof fetch>().mockResolvedValue(Response.json({ code, error: 'rejected' }, { status: 401 })),
  })

test('states whether a token that cannot be renewed expired or is invalid', async () => {
  await expect(createRejectingBackend('E_TOKEN_EXPIRED').listModels()).rejects.toThrow('Could not load models: the access token has expired')
  await expect(createRejectingBackend('E_INVALID_TOKEN').listModels()).rejects.toThrow('Could not load models: the access token is invalid')
})

test('refreshes and retries once when the backend rejects a stored token', async () => {
  const fetchMock = jest
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'E_INVALID_TOKEN', error: 'Invalid or expired token' }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ models: [{ id: 'gpt-test' }] }, { status: 200 }))
  const refreshAccessToken = jest.fn(async () => 'fresh-token')
  const backend = createResponsesBackend({
    accessToken: 'stale-token',
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
    refreshAccessToken,
  })

  await expect(backend.listModels()).resolves.toStrictEqual([
    {
      available: true,
      id: 'gpt-test',
      label: 'gpt-test',
      planEligible: true,
    },
  ])
  expect(refreshAccessToken).toHaveBeenCalledTimes(1)
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(fetchMock.mock.calls[1]?.[1]?.headers).toStrictEqual(expect.objectContaining({ Authorization: 'Bearer fresh-token' }))
})

test('asks the user to log in when the access token is empty', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(Response.json({ error: 'No token provided' }, { status: 401 }))
  const backend = createResponsesBackend({
    accessToken: '',
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await expect(backend.listModels()).rejects.toMatchObject({
    code: 'E_NO_ACCESS_TOKEN_PROVIDED',
    message: 'You must log in to continue.',
  })
})

test('uses the Responses WebSocket for streamed text and function calls', async () => {
  const fetchMock = jest.fn<typeof fetch>()
  const socket = new MockResponsesWebSocket()
  const createWebSocket = jest.fn((_url: string, _protocols: readonly string[]) => socket)
  const deltas: string[] = []
  const backend = createResponsesBackend({
    accessToken: 'access-token-123',
    baseUrl: 'https://backend.example.com',
    createWebSocket,
    fetch: fetchMock,
    responseMethod: 'websocket',
  })

  const resultPromise = backend.runStep({
    input: [
      { content: 'Inspect this repo', role: 'user' },
      {
        callId: 'call-screenshot',
        output: [
          {
            detail: 'original',
            image_url: 'data:image/png;base64,encoded-image',
            type: 'input_image',
          },
        ],
        type: 'function-call-output',
      },
    ],
    modelId: 'gpt-5-test',
    onTextDelta(delta) {
      deltas.push(delta)
    },
    thinkingMode: 'high',
    tools: [],
  })
  socket.open()
  socket.receive({ delta: 'Inspecting ', type: 'response.output_text.delta' })
  socket.receive({ delta: 'now.', type: 'response.output_text.delta' })
  socket.receive({
    item: {
      arguments: '{"uri":"file:///workspace/package.json"}',
      call_id: 'call-1',
      name: 'read_file',
      type: 'function_call',
    },
    type: 'response.output_item.done',
  })
  socket.receive({ response: { id: 'response-1' }, type: 'response.completed' })
  const result = await resultPromise

  expect(deltas).toStrictEqual(['Inspecting ', 'now.'])
  expect(result).toStrictEqual({
    responseId: 'response-1',
    text: 'Inspecting now.',
    toolCalls: [
      {
        arguments: '{"uri":"file:///workspace/package.json"}',
        callId: 'call-1',
        name: 'read_file',
      },
    ],
  })
  expect(fetchMock).not.toHaveBeenCalled()
  expect(createWebSocket).toHaveBeenCalledWith('wss://backend.example.com/api/v1/responses', ['lvce.responses.v1', 'access-token-123'])
  expect(JSON.parse(socket.sent[0])).toStrictEqual(
    expect.objectContaining({
      input: [
        {
          content: [{ text: 'Inspect this repo', type: 'input_text' }],
          role: 'user',
        },
        {
          call_id: 'call-screenshot',
          output: [
            {
              detail: 'original',
              image_url: 'data:image/png;base64,encoded-image',
              type: 'input_image',
            },
          ],
          type: 'function_call_output',
        },
      ],
      model: 'gpt-5-test',
      reasoning: { effort: 'high' },
      type: 'response.create',
    }),
  )
  expect(JSON.parse(socket.sent[0]).tools).toStrictEqual([{ type: 'web_search' }])
  expect(JSON.parse(socket.sent[0])).not.toHaveProperty('stream')
})

test('omits web search from Responses WebSocket requests when disabled', async () => {
  const socket = new MockResponsesWebSocket()
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    createWebSocket: () => socket,
    openAiWebSearch: false,
    responseMethod: 'websocket',
  })
  const resultPromise = backend.runStep({
    input: [{ content: 'Answer from model knowledge.', role: 'user' }],
    modelId: 'gpt-5-test',
    onTextDelta() {},
    tools: [],
  })

  socket.open()
  socket.receive({
    response: { id: 'response-no-search' },
    type: 'response.completed',
  })
  await resultPromise

  expect(JSON.parse(socket.sent[0] || '{}').tools).toStrictEqual([])
})

test('explicitly describes registered computer-use access to the agent', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      id: 'response-computer-use',
      output: [],
    }),
  )
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await backend.runStep({
    input: [{ content: 'Can you use the computer?', role: 'user' }],
    modelId: 'gpt-test',
    onTextDelta() {},
    tools: [
      {
        description: 'Inspect desktop readiness.',
        inputSchema: { properties: {}, type: 'object' },
        name: 'computer_use_doctor',
      },
    ],
  })

  const body = fetchMock.mock.calls[0][1]?.body
  if (typeof body !== 'string') {
    throw new TypeError('Expected a JSON request body')
  }
  const request = JSON.parse(body) as Readonly<Record<string, unknown>>
  expect(request.instructions).toStrictEqual(expect.stringContaining('You have direct access to observe and control the local Linux desktop'))
  expect(request.instructions).toStrictEqual(expect.stringContaining('start with computer_use_doctor'))
  expect(request.instructions).toStrictEqual(expect.stringContaining('Do not say that computer use or GUI control is unavailable'))
  expect(request.instructions).toStrictEqual(expect.stringContaining('relative: true'))
})

test('falls back to the realtime route when the responses upgrade fails', async () => {
  const modernSocket = new MockResponsesWebSocket()
  const fallbackSocket = new MockResponsesWebSocket()
  const sockets = [modernSocket, fallbackSocket]
  const fallbackCreated = Promise.withResolvers<void>()
  const createWebSocket = jest.fn((_url: string, _protocols: readonly string[]) => {
    const socket = sockets.shift()
    if (!socket) {
      throw new Error('Unexpected WebSocket connection')
    }
    if (socket === fallbackSocket) {
      fallbackCreated.resolve()
    }
    return socket
  })
  const backend = createResponsesBackend({
    accessToken: 'access-token-123',
    baseUrl: 'https://backend.example.com',
    createWebSocket,
    responseMethod: 'websocket',
  })

  const result = backend.runStep({
    input: [{ content: 'Inspect this repo', role: 'user' }],
    modelId: 'gpt-test',
    onTextDelta() {},
    tools: [],
  })
  modernSocket.failConnection()
  await fallbackCreated.promise
  fallbackSocket.open()
  fallbackSocket.receive({
    response: {
      id: 'response-legacy',
      output: [
        {
          content: [{ text: 'Legacy response.', type: 'output_text' }],
          type: 'message',
        },
      ],
    },
    type: 'response.completed',
  })

  await expect(result).resolves.toStrictEqual({
    responseId: 'response-legacy',
    text: 'Legacy response.',
    toolCalls: [],
  })
  expect(createWebSocket).toHaveBeenNthCalledWith(1, 'wss://backend.example.com/api/v1/responses', ['lvce.responses.v1', 'access-token-123'])
  expect(createWebSocket).toHaveBeenNthCalledWith(2, 'wss://backend.example.com/api/v1/realtime', ['lvce.responses.v1', 'access-token-123'])
  expect(JSON.parse(fallbackSocket.sent[0])).toStrictEqual(
    expect.objectContaining({
      model: 'gpt-test',
      type: 'response.create',
    }),
  )
  expect(JSON.parse(fallbackSocket.sent[0])).not.toHaveProperty('stream')
})

test('uses non-streaming responses unless streaming is explicitly supported', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      id: 'response-2',
      output: [
        {
          content: [{ text: 'Finished without streaming.', type: 'output_text' }],
          type: 'message',
        },
        {
          arguments: '{"uri":"file:///workspace/package.json"}',
          call_id: 'call-2',
          name: 'read_file',
          type: 'function_call',
        },
      ],
    }),
  )
  const deltas: string[] = []
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  const result = await backend.runStep({
    input: [{ content: 'Inspect this repo', role: 'user' }],
    modelId: 'gpt-test',
    onTextDelta(delta) {
      deltas.push(delta)
    },
    tools: [],
  })

  expect(deltas).toStrictEqual([])
  expect(result).toStrictEqual({
    responseId: 'response-2',
    text: 'Finished without streaming.',
    toolCalls: [
      {
        arguments: '{"uri":"file:///workspace/package.json"}',
        callId: 'call-2',
        name: 'read_file',
      },
    ],
  })
  const body = fetchMock.mock.calls[0][1]?.body
  if (typeof body !== 'string') {
    throw new TypeError('Expected a JSON request body')
  }
  expect(JSON.parse(body)).toStrictEqual(expect.objectContaining({ stream: false }))
})

test('surfaces backend errors without retrying unsafe work', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(
    Response.json(
      { error: { message: 'Plan limit reached' } },
      {
        status: 429,
      },
    ),
  )
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await expect(
    backend.runStep({
      input: [{ content: 'Work', role: 'user' }],
      modelId: 'gpt-5-test',
      onTextDelta() {},
      tools: [],
    }),
  ).rejects.toThrow('Plan limit reached')
})

test.each([
  [429, 'OpenRouter is rate limiting requests. Please wait a moment and try again. (E_OPENROUTER_TOO_MANY_REQUESTS, 429)'],
  [404, 'The selected OpenRouter model could not be found. Check the model name and try again. (E_OPENROUTER_MODEL_NOT_FOUND, 404)'],
])('explains OpenRouter HTTP %s errors without duplicating the status', async (status, expected) => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(
    Response.json(
      {
        code: 'OPENROUTER_REQUEST_FAILED',
        error: `OpenRouter request failed (${status})`,
      },
      { status },
    ),
  )
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await expect(
    backend.runStep({
      input: [{ content: 'Work', role: 'user' }],
      modelId: 'openrouter/vendor/model',
      onTextDelta() {},
      tools: [],
    }),
  ).rejects.toThrow(expected)
})

test('surfaces the OpenRouter invalid response id diagnostic and code', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(
    Response.json(
      {
        code: 'E_OPENROUTER_API_BAD_RESPONSE',
        error:
          "Openrouter reports request as invalid: [ApiIdParam] [previous_response_id] [invalid_id_prefix] Invalid 'previous_response_id': 'gen-123'. Expected an ID that begins with 'resp'.",
      },
      { status: 400 },
    ),
  )
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await expect(
    backend.runStep({
      input: [{ content: 'Work', role: 'user' }],
      modelId: 'openrouter/vendor/model',
      onTextDelta() {},
      previousResponseId: 'gen-123',
      responseHistory: [{ content: 'Work', role: 'user' }],
      tools: [],
    }),
  ).rejects.toThrow(
    "Openrouter reports request as invalid: [ApiIdParam] [previous_response_id] [invalid_id_prefix] Invalid 'previous_response_id': 'gen-123'. Expected an ID that begins with 'resp'. (E_OPENROUTER_API_BAD_RESPONSE, 400)",
  )
})

test('keeps generic error handling for other providers', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(
    Response.json(
      { error: { message: 'Plan limit reached' } },
      {
        status: 429,
      },
    ),
  )
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await expect(
    backend.runStep({
      input: [{ content: 'Work', role: 'user' }],
      modelId: 'gpt-5-test',
      onTextDelta() {},
      tools: [],
    }),
  ).rejects.toThrow('Model request failed (429): Plan limit reached')
})

test('surfaces backend WebSocket error messages', async () => {
  const socket = new MockResponsesWebSocket()
  const createWebSocket = jest.fn(() => socket)
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    createWebSocket,
    responseMethod: 'websocket',
  })

  const result = backend.runStep({
    input: [{ content: 'Work', role: 'user' }],
    modelId: 'gpt-5-test',
    onTextDelta() {},
    tools: [],
  })
  socket.open()
  socket.receive({
    error: { message: 'Monthly allowance exceeded' },
    status: 402,
    type: 'error',
  })

  await expect(result).rejects.toThrow('Monthly allowance exceeded')
  expect(createWebSocket).toHaveBeenCalledTimes(1)
})

test('lists connected provider models alongside OpenAI models', async () => {
  const backend = createResponsesBackend({
    accessToken: 'lvce-token',
    baseUrl: 'https://backend.example.com',
    fetch: jest.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        models: [
          { id: 'gpt-test', provider: 'openai' },
          {
            id: 'openrouter/vendor/free:free',
            label: 'Free model (OpenRouter)',
            planEligible: true,
            provider: 'openrouter',
          },
          { id: 'claude/claude-test', provider: 'anthropic' },
          { id: 'anthropic/claude-hosted', provider: 'anthropic' },
        ],
      }),
    ),
  })
  const models = await backend.listModels()
  expect(models.map((model) => model.id)).toStrictEqual(['gpt-test', 'openrouter/vendor/free:free', 'claude/claude-test'])
})

test.each(['openrouter/vendor/free:free', 'claude/claude-test'])(
  'routes %s through backend HTTP and preserves tool history across turns',
  async (modelId) => {
    const toolCall = {
      arguments: '{}',
      call_id: 'call-1',
      name: 'read_file',
      type: 'function_call',
    }
    const fetchMock = jest
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id: 'response-1', output: [toolCall] }))
      .mockResolvedValueOnce(
        Response.json({
          id: 'response-2',
          output: [
            {
              content: [{ text: 'Done', type: 'output_text' }],
              role: 'assistant',
              type: 'message',
            },
          ],
        }),
      )
    const createWebSocket = jest.fn(() => new MockResponsesWebSocket())
    const backend = createResponsesBackend({
      accessToken: 'lvce-token',
      baseUrl: 'https://backend.example.com',
      createWebSocket,
      fetch: fetchMock,
      openAiWebSearch: true,
      responseMethod: 'websocket',
    })
    const first = await backend.runStep({
      input: [{ content: 'Read the file', role: 'user' }],
      modelId,
      onTextDelta: () => {},
      tools: [],
    })
    expect(first.toolCalls[0].callId).toBe('call-1')
    const second = await backend.runStep({
      input: [
        {
          callId: 'call-1',
          output: 'file content',
          type: 'function-call-output',
        },
      ],
      modelId,
      onTextDelta: () => {},
      previousResponseId: first.responseId,
      ...(first.responseHistory && { responseHistory: first.responseHistory }),
      tools: [],
    })
    expect(createWebSocket).not.toHaveBeenCalled()
    expect(second.text).toBe('Done')
    expect(fetchMock.mock.calls[1][0]).toBe('https://backend.example.com/api/v1/responses')
    const request = JSON.parse(fetchMock.mock.calls[1][1]?.body as string)
    expect(request.previous_response_id).toBeUndefined()
    expect(request.store).toBe(false)
    expect(request.stream).toBe(false)
    expect(request.tools).toStrictEqual([])
    expect(request.include).toBeUndefined()
    expect(request.input).toStrictEqual([
      {
        content: [{ text: 'Read the file', type: 'input_text' }],
        role: 'user',
      },
      toolCall,
      {
        call_id: 'call-1',
        output: 'file content',
        type: 'function_call_output',
      },
    ])
    expect(fetchMock.mock.calls[1][1]?.headers).toStrictEqual(expect.objectContaining({ Authorization: 'Bearer lvce-token' }))
  },
)

test('does not silently lose an OpenRouter conversation whose history is unavailable', async () => {
  const fetchMock = jest.fn<typeof fetch>()
  const backend = createResponsesBackend({
    accessToken: 'token',
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })
  await expect(
    backend.runStep({
      input: [{ content: 'Continue', role: 'user' }],
      modelId: 'openrouter/vendor/model',
      onTextDelta: () => {},
      previousResponseId: 'old-response',
      tools: [],
    }),
  ).rejects.toThrow('history is unavailable')
  expect(fetchMock).not.toHaveBeenCalled()
})

const claudeToolResultStep = {
  input: [
    {
      callId: 'call-1',
      output: 'file content',
      type: 'function-call-output',
    },
  ],
  modelId: 'claude/claude-test',
  onTextDelta: () => {},
  previousResponseId: 'response-1',
  responseHistory: [
    {
      arguments: '{}',
      call_id: 'call-1',
      name: 'read_file',
      type: 'function_call',
    },
  ],
  tools: [],
} as const

test('retries the same Claude step once after a dropped connection', async () => {
  const fetchMock = jest
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(
      Response.json({
        id: 'response-2',
        output: [
          {
            content: [{ text: 'Recovered', type: 'output_text' }],
            role: 'assistant',
            type: 'message',
          },
        ],
      }),
    )
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await expect(backend.runStep(claudeToolResultStep)).resolves.toMatchObject({
    text: 'Recovered',
  })
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(fetchMock.mock.calls[1]).toStrictEqual(fetchMock.mock.calls[0])
})

test('reports a coded Claude connection error when the retry also fails', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'))
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await expect(backend.runStep(claudeToolResultStep)).rejects.toMatchObject({
    code: 'E_CLAUDE_CONNECTION',
  })
  expect(fetchMock).toHaveBeenCalledTimes(2)
})

test('does not retry a failed Claude step after cancellation during backoff', async () => {
  jest.useFakeTimers()
  const controller = new AbortController()
  const cancelled = new DOMException('Stopped by the user', 'AbortError')
  const fetchMock = jest.fn<typeof fetch>().mockImplementation(async () => {
    setTimeout(() => controller.abort(cancelled), 0)
    throw new TypeError('Failed to fetch')
  })
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await Promise.all([
    expect(backend.runStep({ ...claudeToolResultStep, signal: controller.signal })).rejects.toBe(cancelled),
    jest.advanceTimersByTimeAsync(0),
  ])
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

test('does not retry a Claude step that receives an HTTP error', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(Response.json({ error: 'Invalid API key' }, { status: 403 }))
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await expect(backend.runStep(claudeToolResultStep)).rejects.toThrow('Invalid API key')
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

test.each([
  {
    code: 'E_CLAUDE_MAX_OUTPUT_TOKENS',
    incomplete_details: { reason: 'max_output_tokens' },
    output: [
      {
        arguments: '{}',
        call_id: 'partial',
        name: 'apply_patch',
        type: 'function_call',
      },
    ],
    status: 'incomplete',
  },
  {
    code: 'E_CLAUDE_EMPTY_RESPONSE',
    output: [{ block: { type: 'redacted_thinking' }, type: 'claude_thinking' }],
  },
])('reports $code instead of completing an unfinished Claude step', async ({ code, ...response }) => {
  const backend = createResponsesBackend({
    accessToken: 'token',
    baseUrl: 'https://backend.example.com',
    fetch: jest.fn<typeof fetch>().mockResolvedValue(Response.json(response)),
  })

  await expect(
    backend.runStep({
      input: [{ content: 'Research', role: 'user' }],
      modelId: 'claude/claude-test',
      onTextDelta: () => {},
      tools: [],
    }),
  ).rejects.toMatchObject({ code })
})

test.each([
  {
    failure: 'missing',
    reason: 'The access token has expired, and there is no refresh token to renew it. Please log in again.',
  },
  {
    failure: 'unchanged',
    reason: 'The access token has expired, and there is no refresh token to renew it. Please log in again.',
  },
  {
    failure: 'rejected',
    reason: 'The access token has expired, and renewing it with the refresh token failed: refresh token already used. Please log in again.',
  },
  {
    failure: 'invalid',
    reason:
      'The access token has expired. A new access token was obtained with the refresh token, but the server rejected it too: the access token is invalid. Please log in again.',
  },
])('requires Login with a specific reason after a $failure refresh without looping', async ({ failure, reason }) => {
  const fetchMock = jest.fn<typeof fetch>().mockImplementation(async (_url, init) => {
    const { Authorization } = (init?.headers || {}) as Record<string, string>
    return Response.json(
      Authorization === 'Bearer rejected-token'
        ? { code: 'E_TOKEN_EXPIRED', error: 'The access token has expired' }
        : { code: 'E_INVALID_TOKEN', error: 'The access token is invalid' },
      { status: 401 },
    )
  })
  const refreshAccessToken = jest.fn(async (_rejectedToken?: string) => {
    if (failure === 'rejected') {
      throw new Error('refresh token already used')
    }
    if (failure === 'unchanged') {
      return 'rejected-token'
    }
    return failure === 'missing' ? '' : 'also-invalid'
  })
  const onLoginRequired = jest.fn()
  const backend = createResponsesBackend({
    accessToken: 'rejected-token',
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
    onLoginRequired,
    refreshAccessToken,
  })
  await expect(backend.listModels()).rejects.toMatchObject({
    code: 'E_ACCESS_TOKEN_REJECTED',
    message: reason,
  })
  expect(refreshAccessToken).toHaveBeenCalledTimes(1)
  expect(refreshAccessToken).toHaveBeenCalledWith('rejected-token')
  expect(onLoginRequired).toHaveBeenCalledTimes(1)
  expect(onLoginRequired).toHaveBeenCalledWith(reason)
  expect(fetchMock).toHaveBeenCalledTimes(failure === 'invalid' ? 2 : 1)
})

test('requires plain Login when there is no token and no refresh', async () => {
  const onLoginRequired = jest.fn()
  const backend = createResponsesBackend({
    accessToken: '',
    baseUrl: 'https://backend.example.com',
    fetch: jest.fn<typeof fetch>().mockResolvedValue(Response.json({ code: 'E_MISSING_TOKEN', error: 'x' }, { status: 401 })),
    onLoginRequired,
    refreshAccessToken: async () => '',
  })
  await expect(backend.listModels()).rejects.toMatchObject({
    code: 'E_NO_ACCESS_TOKEN_PROVIDED',
    message: 'You must log in to continue.',
  })
  expect(onLoginRequired).toHaveBeenCalledWith()
})

test('renews an expired token once for concurrent title, allowance and HTTP step requests', async () => {
  const fetchMock = jest.fn<typeof fetch>().mockImplementation(async (url, init) => {
    const { Authorization } = (init?.headers || {}) as Record<string, string>
    if (Authorization !== 'Bearer fresh-token') {
      return Response.json({ code: 'E_TOKEN_EXPIRED', error: 'The access token has expired' }, { status: 401 })
    }
    if (typeof url === 'string' && url.endsWith('/v1/status')) {
      return Response.json({
        windows: [
          {
            label: 'Daily',
            limit: 10,
            remaining: 5,
            resetAt: '2026-12-07T00:00:00.000Z',
          },
        ],
      })
    }
    return Response.json({
      id: 'response-1',
      output: [
        {
          content: [{ text: 'Done', type: 'output_text' }],
          role: 'assistant',
          type: 'message',
        },
      ],
    })
  })
  const renewal = Promise.withResolvers<string>()
  const refreshAccessToken = jest.fn(async (_rejectedToken?: string) => renewal.promise)
  const onLoginRequired = jest.fn()
  const backend = createResponsesBackend({
    accessToken: 'expired-token',
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
    onLoginRequired,
    refreshAccessToken,
  })
  const results = Promise.all([
    backend.generateTitle?.('hello', 'gpt-test'),
    backend.getAllowance?.('gpt-test'),
    backend.runStep({
      input: [{ content: 'hello', role: 'user' }],
      modelId: 'gpt-test',
      onTextDelta() {},
      tools: [],
    }),
  ])
  await new Promise((resolve) => setTimeout(resolve, 0))
  renewal.resolve('fresh-token')
  const [title, allowance, step] = await results
  expect(title).toBe('Done')
  expect(allowance?.windows).toHaveLength(1)
  expect(step).toMatchObject({ responseId: 'response-1', text: 'Done' })
  expect(refreshAccessToken).toHaveBeenCalledTimes(1)
  expect(onLoginRequired).not.toHaveBeenCalled()
})

test('explains a WebSocket login failure when the refreshed token is rejected', async () => {
  const createWebSocket = jest.fn(() => {
    const socket = new MockResponsesWebSocket()
    queueMicrotask(() => socket.failConnection())
    return socket
  })
  const fetchMock = jest
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'E_TOKEN_EXPIRED', error: 'The access token has expired' }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ code: 'E_INVALID_TOKEN', error: 'The access token is invalid' }, { status: 401 }))
  const onLoginRequired = jest.fn()
  const backend = createResponsesBackend({
    accessToken: 'stale',
    baseUrl: 'https://backend.example.com',
    createWebSocket,
    fetch: fetchMock,
    onLoginRequired,
    refreshAccessToken: async () => 'fresh',
    responseMethod: 'websocket',
  })
  await expect(
    backend.runStep({
      input: [{ content: 'hello', role: 'user' }],
      modelId: 'gpt-test',
      onTextDelta() {},
      tools: [],
    }),
  ).rejects.toMatchObject({
    code: 'E_ACCESS_TOKEN_REJECTED',
    message:
      'The access token has expired. A new access token was obtained with the refresh token, but the server rejected it too: the access token is invalid. Please log in again.',
  })
  expect(onLoginRequired).toHaveBeenCalledTimes(1)
})

test('recovers a rejected WebSocket handshake without duplicating response.create', async () => {
  const sockets: MockResponsesWebSocket[] = []
  const createWebSocket = jest.fn((_url: string, protocols: readonly string[]) => {
    const socket = new MockResponsesWebSocket()
    sockets.push(socket)
    queueMicrotask(() => {
      if (protocols[1] === 'stale') {
        socket.failConnection()
      } else {
        socket.open()
        socket.receive({
          response: { id: 'response-1' },
          type: 'response.completed',
        })
      }
    })
    return socket
  })
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(Response.json({ error: 'Invalid token' }, { status: 401 }))
  const refreshAccessToken = jest.fn(async () => 'fresh')
  const backend = createResponsesBackend({
    accessToken: 'stale',
    baseUrl: 'https://backend.example.com',
    createWebSocket,
    fetch: fetchMock,
    refreshAccessToken,
    responseMethod: 'websocket',
  })
  await expect(
    backend.runStep({
      input: [{ content: 'hello', role: 'user' }],
      modelId: 'gpt-test',
      onTextDelta() {},
      tools: [],
    }),
  ).resolves.toMatchObject({ responseId: 'response-1' })
  expect(refreshAccessToken).toHaveBeenCalledTimes(1)
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(sockets.flatMap((socket) => socket.sent)).toHaveLength(1)
})

test('does not refresh or resubmit after an opened stream fails', async () => {
  const socket = new MockResponsesWebSocket()
  const refreshAccessToken = jest.fn(async () => 'fresh')
  const fetchMock = jest.fn<typeof fetch>()
  const backend = createResponsesBackend({
    accessToken: 'token',
    baseUrl: 'https://backend.example.com',
    createWebSocket: () => socket,
    fetch: fetchMock,
    refreshAccessToken,
    responseMethod: 'websocket',
  })
  const result = backend.runStep({
    input: [{ content: 'hello', role: 'user' }],
    modelId: 'gpt-5-test',
    onTextDelta() {},
    tools: [],
  })
  socket.open()
  socket.failConnection()
  await expect(result).rejects.toThrow('The model response stream failed')
  expect(socket.sent).toHaveLength(1)
  expect(refreshAccessToken).not.toHaveBeenCalled()
  expect(fetchMock).not.toHaveBeenCalled()
})

test('retries an HTTP response request only after authentication rejection', async () => {
  const fetchMock = jest
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ error: 'invalid token' }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ id: 'response-1', output_text: 'done' }))
  const refreshAccessToken = jest.fn(async () => 'fresh')
  const backend = createResponsesBackend({
    accessToken: 'stale',
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
    refreshAccessToken,
  })
  await expect(
    backend.runStep({
      input: [{ content: 'hello', role: 'user' }],
      modelId: 'gpt-test',
      onTextDelta() {},
      tools: [],
    }),
  ).resolves.toMatchObject({ text: 'done' })
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(fetchMock.mock.calls[1][1]?.body).toBe(fetchMock.mock.calls[0][1]?.body)
  expect(fetchMock.mock.calls[1][1]?.headers).toStrictEqual(expect.objectContaining({ Authorization: 'Bearer fresh' }))
})

test('does not resubmit a cancelled request after refreshing', async () => {
  const controller = new AbortController()
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(Response.json({}, { status: 401 }))
  const backend = createResponsesBackend({
    accessToken: 'stale',
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
    refreshAccessToken: async () => {
      controller.abort()
      return 'fresh'
    },
  })
  await expect(
    backend.runStep({
      input: [],
      modelId: 'gpt-test',
      onTextDelta() {},
      signal: controller.signal,
      tools: [],
    }),
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

test('coalesces simultaneous rejections and reuses the rotated token', async () => {
  const refresh = Promise.withResolvers<string>()
  const started = Promise.withResolvers<void>()
  const refreshAccessToken = jest.fn(() => {
    started.resolve()
    return refresh.promise
  })
  const fetchMock = jest.fn<typeof fetch>().mockImplementation(async (_url, options) => {
    return new Headers(options?.headers).get('Authorization') === 'Bearer fresh'
      ? Response.json({ models: [{ id: 'gpt-test' }] })
      : Response.json({}, { status: 401 })
  })
  const backend = createResponsesBackend({
    accessToken: 'stale',
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
    refreshAccessToken,
  })
  const requests = Promise.all([backend.listModels(), backend.listModels()])
  await started.promise
  refresh.resolve('fresh')
  await requests
  expect(refreshAccessToken).toHaveBeenCalledTimes(1)
})

test('does not refresh on non-authentication WebSocket connection failures', async () => {
  const createWebSocket = jest.fn((): MockResponsesWebSocket => {
    const socket = new MockResponsesWebSocket()
    queueMicrotask(() => socket.failConnection())
    return socket
  })
  const refreshAccessToken = jest.fn(async () => 'fresh')
  const backend = createResponsesBackend({
    accessToken: 'token',
    baseUrl: 'https://backend.example.com',
    createWebSocket,
    fetch: jest.fn<typeof fetch>().mockResolvedValue(Response.json({ models: [] })),
    refreshAccessToken,
    responseMethod: 'websocket',
  })
  await expect(
    backend.runStep({
      input: [],
      modelId: 'gpt-test',
      onTextDelta() {},
      tools: [],
    }),
  ).rejects.toThrow('Could not connect')
  expect(refreshAccessToken).not.toHaveBeenCalled()
})

test('preserves web citations and identifies native weather feeds', async () => {
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: jest.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        id: 'resp-sources',
        output: [
          {
            action: {
              sources: [
                { name: 'oai-weather', type: 'api' },
                {
                  title: 'Forecast',
                  url: 'https://weather.example.com/berlin',
                },
              ],
            },
            type: 'web_search_call',
          },
          {
            content: [
              {
                annotations: [
                  {
                    end_index: 16,
                    title: 'Forecast',
                    type: 'url_citation',
                    url: 'https://weather.example.com/berlin',
                  },
                ],
                text: 'Berlin forecast.',
                type: 'output_text',
              },
            ],
            type: 'message',
          },
        ],
      }),
    ),
  })
  const result = await backend.runStep({
    input: [],
    modelId: 'gpt-5-test',
    onTextDelta() {},
    tools: [],
  })
  expect(result.text).toBe('Berlin forecast. [Forecast](https://weather.example.com/berlin)\n\nSources: OpenAI weather feed')
})

test('omits unused web search results while keeping cited links and native feeds', async () => {
  const unusedSources = Array.from({ length: 20 }, (_, index) => ({
    title: `Unused article ${index}`,
    url: `https://news.example.com/unused-${index}`,
  }))
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: jest.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        id: 'resp-compact-sources',
        output: [
          {
            action: {
              sources: [
                { name: 'oai-weather', type: 'api' },
                { title: 'Used article', url: 'https://news.example.com/used' },
                {
                  title: 'Another used article',
                  url: 'https://news.example.com/another',
                },
                ...unusedSources,
                {
                  title: 'Repeated unused article',
                  url: 'https://news.example.com/unused-0',
                },
              ],
            },
            type: 'web_search_call',
          },
          {
            content: [
              {
                annotations: [
                  {
                    end_index: 13,
                    title: 'Used article',
                    type: 'url_citation',
                    url: 'https://news.example.com/used',
                  },
                  {
                    end_index: 28,
                    title: 'Another used article',
                    type: 'url_citation',
                    url: 'https://news.example.com/another',
                  },
                ],
                text: 'First source. Second source.',
                type: 'output_text',
              },
            ],
            type: 'message',
          },
        ],
      }),
    ),
  })
  const result = await backend.runStep({
    input: [],
    modelId: 'gpt-5-test',
    onTextDelta() {},
    tools: [],
  })
  expect(result.text).toBe(
    'First source. [Used article](https://news.example.com/used) Second source. [Another used article](https://news.example.com/another)\n\nSources: OpenAI weather feed',
  )
})

test('cancelling a stream drains the current delta before releasing its turn', async () => {
  const socket = new MockResponsesWebSocket()
  const controller = new AbortController()
  const deltaStarted = Promise.withResolvers<void>()
  const releaseDelta = Promise.withResolvers<void>()
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    createWebSocket: () => socket,
    responseMethod: 'websocket',
  })
  let settled = false
  const request = backend.runStep({
    input: [{ content: 'hello', role: 'user' }],
    modelId: 'gpt-test',
    async onTextDelta() {
      deltaStarted.resolve()
      await releaseDelta.promise
    },
    signal: controller.signal,
    tools: [],
  })
  const result = (async (): Promise<unknown> => {
    try {
      return await request
    } catch (error) {
      settled = true
      return error
    }
  })()
  socket.open()
  socket.receive({ delta: 'partial', type: 'response.output_text.delta' })
  await deltaStarted.promise
  jest.useFakeTimers()
  controller.abort(new Error('stop requested'))
  await jest.advanceTimersByTimeAsync(0)
  expect(socket.readyState).toBe(3)
  expect(settled).toBe(false)
  releaseDelta.resolve()
  await expect(result).resolves.toMatchObject({ message: 'stop requested' })
  expect(settled).toBe(true)
})

test('loads authoritative allowance without sending a model request', async () => {
  const allowance = {
    windows: [
      {
        label: 'Monthly limit',
        limit: 1000,
        remaining: 800.5,
        resetAt: '2026-12-01T00:00:00Z',
      },
    ],
  }
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(Response.json(allowance))
  const backend = createResponsesBackend({
    accessToken: 'token',
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })
  await expect(backend.getAllowance?.('gpt-test')).resolves.toStrictEqual(allowance)
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(fetchMock).toHaveBeenCalledWith('https://backend.example.com/api/v1/status', expect.objectContaining({ credentials: 'include' }))
  await expect(backend.getAllowance?.('openrouter/provider/model')).resolves.toBeUndefined()
  await expect(backend.getAllowance?.('claude/claude-test')).resolves.toBeUndefined()
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

test('rejects invalid allowance and supports older backends', async () => {
  const fetchMock = jest
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        windows: [{ label: 'Monthly', limit: 100, remaining: -1, resetAt: 'bad' }],
      }),
    )
    .mockResolvedValueOnce(new Response('', { status: 404 }))
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })
  await expect(backend.getAllowance?.('gpt-test')).rejects.toThrow('invalid window')
  await expect(backend.getAllowance?.('gpt-test')).resolves.toBeUndefined()
})

test('retains provider context usage from HTTP responses', async () => {
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: jest.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        id: 'response-usage',
        output: [],
        usage: { input_tokens: 1200, output_tokens: 50 },
      }),
    ),
  })
  const result = await backend.runStep({
    input: [{ content: 'Hello', role: 'user' }],
    modelId: 'gpt-test',
    onTextDelta() {},
    tools: [],
  })
  expect(result.usage).toStrictEqual({ inputTokens: 1200, outputTokens: 50 })
})

test('returns generated images from HTTP Responses and requests image generation', async () => {
  const image = {
    output_format: 'png',
    result: 'aGVsbG8=',
    type: 'image_generation_call',
  }
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'response-image', output: [image] }))
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })

  await expect(
    backend.runStep({
      input: [{ content: 'Draw a cat', role: 'user' }],
      modelId: 'gpt-5-test',
      onTextDelta() {},
      thinkingMode: 'medium',
      tools: [],
    }),
  ).resolves.toMatchObject({
    images: [
      {
        dataUrl: 'data:image/png;base64,aGVsbG8=',
        mimeType: 'image/png',
        name: 'Generated image 1.png',
      },
    ],
  })
  const body = fetchMock.mock.calls[0]?.[1]?.body
  if (typeof body !== 'string') {
    throw new TypeError('Expected a JSON request body')
  }
  const request = JSON.parse(body)
  expect(request.tools).toContainEqual({
    model: 'gpt-image-2.5-sunburst',
    type: 'image_generation',
  })
  expect(request).not.toHaveProperty('reasoning')
})

test.each([
  { content: 'can you create images?', images: true, modelId: 'gpt-6.2-sol' },
  { content: 'show image of a cat', images: true, modelId: 'gpt-6.2-sol' },
  { content: 'what is 1 + 1?', images: false, modelId: 'gpt-6.2-sol' },
  { content: 'can you create images?', images: false, modelId: 'gpt-4.1' },
])('describes image generation only with the image tool for $modelId: $content', async ({ content, images, modelId }) => {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'response-image-question', output: [] }))
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: fetchMock,
  })
  await backend.runStep({
    input: [{ content, role: 'user' }],
    modelId,
    onTextDelta() {},
    tools: [],
  })
  const body = fetchMock.mock.calls[0]?.[1]?.body
  if (typeof body !== 'string') {
    throw new TypeError('Expected a JSON request body')
  }
  const request = JSON.parse(body)
  expect(request.tools.some((tool: { readonly type: string }) => tool.type === 'image_generation')).toBe(images)
  expect(request.instructions.includes('You can create images with the image_generation tool.')).toBe(images)
})

test('reports failed image generation details from HTTP Responses', async () => {
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: jest.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        id: 'response-image-error',
        output: [
          {
            error: {
              code: 'organization_verification_required',
              message: 'Verify your organization to use image generation.',
            },
            status: 'failed',
            type: 'image_generation_call',
          },
          {
            content: [
              {
                text: 'The image tool encountered an error.',
                type: 'output_text',
              },
            ],
            role: 'assistant',
            type: 'message',
          },
        ],
      }),
    ),
  })

  await expect(
    backend.runStep({
      input: [{ content: 'Draw a cat', role: 'user' }],
      modelId: 'gpt-6.1-sol',
      onTextDelta() {},
      tools: [],
    }),
  ).resolves.toMatchObject({
    text: 'The image tool encountered an error.\n\nImage generation failed (organization_verification_required: Verify your organization to use image generation.).',
  })
})

test('reports image generation calls that are still running when HTTP Responses complete', async () => {
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: jest.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        id: 'response-image-incomplete',
        output: [
          {
            status: 'generating',
            type: 'image_generation_call',
          },
        ],
        status: 'completed',
      }),
    ),
  })

  await expect(
    backend.runStep({
      input: [{ content: 'Draw a cat', role: 'user' }],
      modelId: 'gpt-6.1-sol',
      onTextDelta() {},
      tools: [],
    }),
  ).resolves.toMatchObject({
    text: 'Image generation did not complete (status: generating). The provider ended the response before returning an image.',
  })
})

test('retains provider context usage from WebSocket responses', async () => {
  const socket = new MockResponsesWebSocket()
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    createWebSocket: () => socket,
    responseMethod: 'websocket',
  })
  const pending = backend.runStep({
    input: [{ content: 'Hello', role: 'user' }],
    modelId: 'gpt-test',
    onTextDelta() {},
    tools: [],
  })
  socket.open()
  socket.receive({
    response: {
      id: 'response-usage',
      output: [],
      usage: { input_tokens: 1200, output_tokens: 50 },
    },
    type: 'response.completed',
  })
  await expect(pending).resolves.toMatchObject({
    usage: { inputTokens: 1200, outputTokens: 50 },
  })
})

test('returns generated images from completed WebSocket Responses', async () => {
  const socket = new MockResponsesWebSocket()
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    createWebSocket: () => socket,
    responseMethod: 'websocket',
  })
  const pending = backend.runStep({
    input: [{ content: 'Draw a cat', role: 'user' }],
    modelId: 'gpt-5-test',
    onTextDelta() {},
    thinkingMode: 'medium',
    tools: [],
  })
  socket.open()
  socket.receive({
    response: {
      id: 'response-image',
      output: [
        {
          output_format: 'webp',
          result: 'aGVsbG8=',
          type: 'image_generation_call',
        },
      ],
    },
    type: 'response.completed',
  })

  await expect(pending).resolves.toMatchObject({
    images: [
      {
        dataUrl: 'data:image/webp;base64,aGVsbG8=',
        mimeType: 'image/webp',
      },
    ],
  })
  expect(JSON.parse(socket.sent[0])).not.toHaveProperty('reasoning')
})

test('reports the start of streamed image generation once', async () => {
  const socket = new MockResponsesWebSocket()
  const onImageGenerationStart = jest.fn<() => void>()
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    createWebSocket: () => socket,
    responseMethod: 'websocket',
  })
  const pending = backend.runStep({
    input: [{ content: 'Draw a cat', role: 'user' }],
    modelId: 'gpt-5-test',
    onImageGenerationStart,
    onTextDelta() {},
    tools: [],
  })
  socket.open()
  socket.receive({
    item: { type: 'image_generation_call' },
    type: 'response.output_item.added',
  })
  socket.receive({
    response: { id: 'response-image' },
    type: 'response.completed',
  })
  await pending

  expect(onImageGenerationStart).toHaveBeenCalledTimes(1)
})

test('reports a bounded image generation fallback for non-streaming responses', async () => {
  const onImageGenerationStart = jest.fn<() => void>()
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    fetch: jest.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'response-image', output: [] })),
  })
  await backend.runStep({
    input: [{ content: 'Draw a cat', role: 'user' }],
    modelId: 'gpt-5-test',
    onImageGenerationStart,
    onTextDelta() {},
    tools: [],
  })

  expect(onImageGenerationStart).toHaveBeenCalledTimes(1)
})

test('reports image generation calls that are still running when WebSocket Responses complete', async () => {
  const socket = new MockResponsesWebSocket()
  const backend = createResponsesBackend({
    baseUrl: 'https://backend.example.com',
    createWebSocket: () => socket,
    responseMethod: 'websocket',
  })
  const pending = backend.runStep({
    input: [{ content: 'Draw a cat', role: 'user' }],
    modelId: 'gpt-6.1-sol',
    onTextDelta() {},
    tools: [],
  })
  socket.open()
  socket.receive({
    response: {
      id: 'response-image-incomplete',
      output: [
        {
          status: 'generating',
          type: 'image_generation_call',
        },
      ],
      status: 'completed',
    },
    type: 'response.completed',
  })

  await expect(pending).resolves.toMatchObject({
    text: 'Image generation did not complete (status: generating). The provider ended the response before returning an image.',
  })
})

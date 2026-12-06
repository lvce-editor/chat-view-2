/* eslint-disable @typescript-eslint/explicit-function-return-type, @typescript-eslint/prefer-readonly-parameter-types */
import type { AgentToolHost } from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import { expect, jest, test } from '@jest/globals'
import type { AgentBackend } from '../src/parts/AgentBackend/AgentBackend.ts'
import type { ChatTask } from '../src/parts/ChatApi/ChatApi.ts'
import { createAgentChatApi } from '../src/parts/AgentChatApi/AgentChatApi.ts'
import {
  createContextCompactor,
  summaryInstructions,
} from '../src/parts/ContextCompaction/ContextCompaction.ts'
import { createResponsesBackend } from '../src/parts/ResponsesBackend/ResponsesBackend.ts'
import { createMemoryTaskStore } from '../src/parts/TaskStore/TaskStore.ts'

const readCall = {
  arguments: '{"uri":"file:///repo/a.ts"}',
  callId: 'call-1',
  name: 'read_file',
}

const createToolHost = (): AgentToolHost => ({
  beginTurn() {},
  async execute() {
    return { content: 'file contents', isError: false }
  },
  getChangedFiles() {
    return []
  },
  getDefinitions() {
    return [
      {
        description: 'Read a file',
        inputSchema: { type: 'object' },
        name: 'read_file',
      },
    ]
  },
  async getWorkspaceContext() {
    return 'Workspace: file:///repo/'
  },
  async revert() {
    return []
  },
})

const listModels = async () => []

const contextCompactor = createContextCompactor({
  getContextWindow: () => 1000,
})

const getCompactionEvents = (task: ChatTask) =>
  task.events.filter(
    (event) =>
      event.type === 'activity' &&
      event.label === 'Compacting conversation context',
  )

test('resets an OpenAI response chain with a summary near the context window', async () => {
  const trace: unknown[] = []
  const runStep = jest
    .fn<AgentBackend['runStep']>()
    .mockResolvedValueOnce({
      responseId: 'response-1',
      text: '',
      toolCalls: [readCall],
      usage: { inputTokens: 900, outputTokens: 50 },
    })
    .mockResolvedValueOnce({
      responseId: 'summary-response',
      text: 'Read src/a.ts; it exports a.',
      toolCalls: [],
      usage: { inputTokens: 960, outputTokens: 20 },
    })
    .mockResolvedValueOnce({
      responseId: 'response-2',
      text: 'Done.',
      toolCalls: [],
      usage: { inputTokens: 120, outputTokens: 10 },
    })
  const api = createAgentChatApi({
    backend: { listModels, runStep },
    contextCompactor,
    store: createMemoryTaskStore(),
    toolHost: createToolHost(),
  })

  const task = await api.createTask('Inspect a.ts', 'gpt-5.4', {
    onTrace(message) {
      trace.push(message)
    },
  })

  expect(task.status).toBe('completed')
  expect(runStep).toHaveBeenCalledTimes(3)
  const summaryOptions = runStep.mock.calls[1][0]
  expect(summaryOptions.previousResponseId).toBe('response-1')
  expect(summaryOptions.tools).toEqual([])
  expect(summaryOptions.input).toEqual([
    {
      callId: 'call-1',
      output: 'file contents',
      type: 'function-call-output',
    },
    { content: summaryInstructions, role: 'user' },
  ])
  const nextOptions = runStep.mock.calls[2][0]
  expect(nextOptions.previousResponseId).toBeUndefined()
  expect(nextOptions.responseHistory).toBeUndefined()
  expect(nextOptions.input).toHaveLength(1)
  const [message] = nextOptions.input
  expect(message).toMatchObject({ role: 'user' })
  const { content } = message as { readonly content: string }
  expect(content).toContain('Workspace: file:///repo/')
  expect(content).toContain('Read src/a.ts; it exports a.')
  expect(content).toContain('"Inspect a.ts"')
  expect(content).toContain('Continue the unfinished task')
  expect(task.responseId).toBe('response-2')
  expect(task.contextUsage).toEqual({
    inputTokens: 120,
    modelId: 'gpt-5.4',
    outputTokens: 10,
  })
  expect(getCompactionEvents(task)).toEqual([
    expect.objectContaining({ status: 'running' }),
    expect.objectContaining({
      detail: 'Summarized about 950 tokens of earlier conversation.',
      status: 'completed',
    }),
  ])
  expect(trace).toContainEqual(
    expect.objectContaining({
      content: 'Read src/a.ts; it exports a.',
      customType: 'context.compacted',
      role: 'custom',
    }),
  )
})

test('does not change requests below the compaction threshold', async () => {
  const runStep = jest
    .fn<AgentBackend['runStep']>()
    .mockResolvedValueOnce({
      responseId: 'response-1',
      text: '',
      toolCalls: [readCall],
      usage: { inputTokens: 700, outputTokens: 50 },
    })
    .mockResolvedValueOnce({
      responseId: 'response-2',
      text: 'Done.',
      toolCalls: [],
    })
  const api = createAgentChatApi({
    backend: { listModels, runStep },
    contextCompactor,
    store: createMemoryTaskStore(),
    toolHost: createToolHost(),
  })

  const task = await api.createTask('Inspect a.ts', 'gpt-5.4')

  expect(runStep).toHaveBeenCalledTimes(2)
  expect(runStep.mock.calls[1][0]).toMatchObject({
    input: [
      {
        callId: 'call-1',
        output: 'file contents',
        type: 'function-call-output',
      },
    ],
    previousResponseId: 'response-1',
  })
  expect(getCompactionEvents(task)).toEqual([])
})

test('keeps the full history when the summary request fails', async () => {
  const runStep = jest
    .fn<AgentBackend['runStep']>()
    .mockResolvedValueOnce({
      responseId: 'response-1',
      text: '',
      toolCalls: [readCall],
      usage: { inputTokens: 900, outputTokens: 50 },
    })
    .mockRejectedValueOnce(new Error('Model request failed (502)'))
    .mockResolvedValueOnce({
      responseId: 'response-2',
      text: 'Done.',
      toolCalls: [],
    })
  const api = createAgentChatApi({
    backend: { listModels, runStep },
    contextCompactor,
    store: createMemoryTaskStore(),
    toolHost: createToolHost(),
  })

  const task = await api.createTask('Inspect a.ts', 'gpt-5.4')

  expect(task.status).toBe('completed')
  expect(runStep).toHaveBeenCalledTimes(3)
  expect(runStep.mock.calls[2][0]).toMatchObject({
    input: [
      {
        callId: 'call-1',
        output: 'file contents',
        type: 'function-call-output',
      },
    ],
    previousResponseId: 'response-1',
  })
  expect(getCompactionEvents(task).at(-1)).toMatchObject({
    detail:
      'Kept the full conversation because summarizing failed: Model request failed (502)',
    status: 'failed',
  })
})

test('stops instead of continuing when compaction is aborted', async () => {
  const controller = new AbortController()
  const runStep = jest
    .fn<AgentBackend['runStep']>()
    .mockResolvedValueOnce({
      responseId: 'response-1',
      text: '',
      toolCalls: [readCall],
      usage: { inputTokens: 900, outputTokens: 50 },
    })
    .mockImplementationOnce(async () => {
      controller.abort()
      throw new DOMException('Aborted', 'AbortError')
    })
  const api = createAgentChatApi({
    backend: { listModels, runStep },
    contextCompactor,
    store: createMemoryTaskStore(),
    toolHost: createToolHost(),
  })

  const task = await api.createTask('Inspect a.ts', 'gpt-5.4', {
    signal: controller.signal,
  })

  expect(task.status).toBe('stopped')
  expect(runStep).toHaveBeenCalledTimes(2)
})

test('compacts before a follow-up message and keeps its attachments', async () => {
  const runStep = jest
    .fn<AgentBackend['runStep']>()
    .mockResolvedValueOnce({
      responseId: 'response-1',
      text: 'First answer.',
      toolCalls: [],
      usage: { inputTokens: 900, outputTokens: 50 },
    })
    .mockResolvedValueOnce({
      responseId: 'summary-response',
      text: 'The user asked a first question.',
      toolCalls: [],
    })
    .mockResolvedValueOnce({
      responseId: 'response-2',
      text: 'Second answer.',
      toolCalls: [],
    })
  const api = createAgentChatApi({
    backend: { listModels, runStep },
    contextCompactor,
    store: createMemoryTaskStore(),
    toolHost: createToolHost(),
  })
  const attachment = {
    dataUrl: 'data:image/png;base64,aGVsbG8=',
    mimeType: 'image/png',
    name: 'sample.png',
  }

  const first = await api.createTask('First question', 'gpt-5.4')
  const second = await api.sendMessage(first, 'Second question', {
    attachments: [attachment],
  })

  expect(second.status).toBe('completed')
  expect(runStep.mock.calls[1][0]).toMatchObject({
    input: [{ content: summaryInstructions, role: 'user' }],
    previousResponseId: 'response-1',
  })
  const nextOptions = runStep.mock.calls[2][0]
  expect(nextOptions.previousResponseId).toBeUndefined()
  expect(nextOptions.input).toHaveLength(1)
  const [message] = nextOptions.input
  expect(message).toMatchObject({ attachments: [attachment], role: 'user' })
  const { content } = message as { readonly content: string }
  // The turn's own message already carries the workspace context.
  expect(content.split('Workspace: file:///repo/')).toHaveLength(2)
  expect(content).toContain('The user asked a first question.')
  expect(content).not.toContain('Continue the unfinished task')
  expect(content.endsWith('User task:\nSecond question')).toBe(true)
})

test('does not compact again before a compacted request reports usage', async () => {
  const runStep = jest
    .fn<AgentBackend['runStep']>()
    .mockResolvedValueOnce({
      responseId: 'response-1',
      text: '',
      toolCalls: [readCall],
      usage: { inputTokens: 900, outputTokens: 50 },
    })
    .mockResolvedValueOnce({
      responseId: 'summary-1',
      text: 'Summary 1',
      toolCalls: [],
    })
    .mockResolvedValueOnce({
      responseId: 'response-2',
      text: '',
      toolCalls: [{ ...readCall, callId: 'call-2' }],
      usage: { inputTokens: 900, outputTokens: 50 },
    })
    .mockResolvedValueOnce({
      responseId: 'response-3',
      text: 'Done.',
      toolCalls: [],
    })
  const api = createAgentChatApi({
    backend: { listModels, runStep },
    contextCompactor,
    store: createMemoryTaskStore(),
    toolHost: createToolHost(),
  })

  const task = await api.createTask('Inspect a.ts', 'gpt-5.4')

  expect(task.status).toBe('completed')
  expect(runStep).toHaveBeenCalledTimes(4)
  expect(runStep.mock.calls[3][0].previousResponseId).toBe('response-2')
})

test('replays a compacted Claude history without orphaned tool items', async () => {
  const bodies: Record<string, unknown>[] = []
  const responses = [
    {
      id: 'claude-1',
      output: [
        { id: 'reasoning-1', summary: [], type: 'reasoning' },
        {
          arguments: readCall.arguments,
          call_id: readCall.callId,
          name: readCall.name,
          type: 'function_call',
        },
      ],
      usage: { input_tokens: 170_000, output_tokens: 100 },
    },
    {
      id: 'claude-summary',
      output: [
        {
          content: [{ text: 'Summary: a.ts was read.', type: 'output_text' }],
          role: 'assistant',
          type: 'message',
        },
      ],
      usage: { input_tokens: 170_200, output_tokens: 20 },
    },
    {
      id: 'claude-2',
      output: [
        {
          content: [{ text: 'Done.', type: 'output_text' }],
          role: 'assistant',
          type: 'message',
        },
      ],
      usage: { input_tokens: 400, output_tokens: 5 },
    },
  ]
  const fetchMock = jest
    .fn<typeof fetch>()
    .mockImplementation(async (_url, init) => {
      bodies.push(
        JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<
          string,
          unknown
        >,
      )
      return Response.json(responses[bodies.length - 1])
    })
  const api = createAgentChatApi({
    backend: createResponsesBackend({
      baseUrl: 'https://backend.example.com',
      fetch: fetchMock,
    }),
    contextCompactor: createContextCompactor(),
    store: createMemoryTaskStore(),
    toolHost: createToolHost(),
  })

  const task = await api.createTask('Inspect a.ts', 'claude/claude-sonnet-4-5')

  expect(task.status).toBe('completed')
  expect(bodies).toHaveLength(3)
  const summaryInput = bodies[1].input as readonly Record<string, unknown>[]
  expect(summaryInput.map((item) => item.type || item.role)).toEqual([
    'user',
    'reasoning',
    'function_call',
    'function_call_output',
    'user',
  ])
  expect(bodies[1].tools).toEqual([])
  const compactedInput = bodies[2].input as readonly Record<string, unknown>[]
  expect(compactedInput).toHaveLength(1)
  expect(compactedInput[0]).toMatchObject({ role: 'user' })
  expect(JSON.stringify(compactedInput)).toContain('Summary: a.ts was read.')
  expect(JSON.stringify(compactedInput)).not.toContain('function_call')
  expect(bodies[2].previous_response_id).toBeUndefined()
  expect(task.responseHistory?.map((item) => item.type || item.role)).toEqual([
    'user',
    'message',
  ])
  expect(task.contextUsage).toEqual({
    inputTokens: 400,
    modelId: 'claude/claude-sonnet-4-5',
    outputTokens: 5,
  })
})

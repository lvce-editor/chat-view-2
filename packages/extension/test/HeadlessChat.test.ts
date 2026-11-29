import { expect, jest, test } from '@jest/globals'
import type {
  ChatApi,
  ChatTask,
  ChatTraceMessage,
} from '../src/parts/ChatApi/ChatApi.ts'
import { createHeadlessChatCommands } from '../src/parts/HeadlessChat/HeadlessChat.ts'

const sessionIdRegex = /^session-/

const completedTask = (id: string): ChatTask => ({
  createdAt: '2026-07-14T00:00:00.000Z',
  events: [],
  id,
  modelId: 'test-model',
  status: 'completed',
  title: 'Test task',
  updatedAt: '2026-07-14T00:00:00.000Z',
})

test('creates a session and sends messages through the real chat API surface', async () => {
  const firstTask = completedTask('task-1')
  const secondTask = completedTask('task-2')
  const api = {
    createTask: jest.fn(async () => firstTask),
    listModels: jest.fn(async () => [
      {
        available: true,
        id: 'test-model',
        label: 'Test model',
        planEligible: true,
      },
    ]),
    sendMessage: jest.fn(async () => secondTask),
  } as unknown as ChatApi
  const commands = createHeadlessChatCommands(async () => api)

  const sessionId = await commands.createSession('test-model')
  const created = await commands.sendMessage('First message')
  const continued = await commands.sendMessage('Second message')

  expect(sessionId.startsWith('session-')).toBe(true)
  expect(created).toBe(firstTask)
  expect(continued).toBe(secondTask)
  expect(api.createTask).toHaveBeenCalledWith(
    'First message',
    'test-model',
    expect.objectContaining({ onTrace: expect.any(Function) }),
  )
  expect(api.sendMessage).toHaveBeenCalledWith(
    firstTask,
    'Second message',
    expect.objectContaining({ onTrace: expect.any(Function) }),
  )
})

test('rejects unavailable models and unknown sessions', async () => {
  const api = {
    listModels: jest.fn(async () => []),
  } as unknown as ChatApi
  const commands = createHeadlessChatCommands(async () => api)

  await expect(commands.createSession('missing-model')).rejects.toThrow(
    'Chat model is not available: missing-model',
  )
  await expect(
    commands.sendMessage('missing-session', 'Hello'),
  ).rejects.toThrow('Headless chat session was not found: missing-session')
})

test('propagates a failed agent task through the command boundary', async () => {
  const task: ChatTask = {
    ...completedTask('failed-task'),
    events: [
      {
        id: 'error-1',
        message: 'Model request failed',
        timestamp: '2026-07-14T00:00:00.000Z',
        type: 'error',
      },
    ],
    status: 'failed',
  }
  const api = {
    createTask: jest.fn(async () => task),
    listModels: jest.fn(async () => [
      {
        available: true,
        id: 'test-model',
        label: 'Test model',
        planEligible: true,
      },
    ]),
  } as unknown as ChatApi
  const commands = createHeadlessChatCommands(async () => api)

  await commands.createSession('test-model')
  await expect(commands.sendMessage('Hello')).rejects.toThrow(
    'Model request failed',
  )
})

test('returns a complete prompt result with collected trace messages', async () => {
  const task = completedTask('task-1')
  const api = {
    async createTask(
      _message: string,
      _modelId: string,
      options?: { readonly onTrace?: (message: unknown) => void },
    ) {
      options?.onTrace?.({
        content: 'Fix the tests',
        role: 'user',
        timestamp: 1,
      })
      return task
    },
    async listModels() {
      return [
        {
          available: true,
          id: 'test-model',
          label: 'Test model',
          planEligible: true,
        },
      ]
    },
  } as unknown as ChatApi
  const commands = createHeadlessChatCommands(async () => api)

  const result = await commands.runPrompt('Fix the tests', 'test-model')

  expect(result).toEqual({
    sessionId: expect.stringMatching(sessionIdRegex),
    status: 'completed',
    task,
    trace: [
      {
        content: 'Fix the tests',
        role: 'user',
        timestamp: 1,
      },
    ],
  })
})

test('forwards prompt authentication and a normalized file system sandbox to the chat API', async () => {
  const task = completedTask('task-1')
  const api = {
    createTask: jest.fn(async () => task),
    listModels: jest.fn(async () => [
      {
        available: true,
        id: 'test-model',
        label: 'Test model',
        planEligible: true,
      },
    ]),
  } as unknown as ChatApi
  const createChatApi = jest.fn(async (_options?: unknown) => api)
  const commands = createHeadlessChatCommands(createChatApi)

  const result = await commands.runPrompt(
    'Inspect the tests',
    undefined,
    {
      allowRead: false,
      allowWrite: true,
      root: '.',
    },
    'startup-access-token',
  )

  expect(result.status).toBe('completed')
  expect(createChatApi).toHaveBeenCalledWith({
    accessToken: 'startup-access-token',
    computerUseEnabled: false,
    fileSystemAccess: {
      allowRead: true,
      allowWrite: true,
      root: '.',
    },
  })
})

test('fails closed for an unsupported file system sandbox root', async () => {
  const commands = createHeadlessChatCommands()

  const result = await commands.runPrompt('Inspect the tests', undefined, {
    allowRead: true,
    allowWrite: false,
    root: '/tmp',
  })

  expect(result).toEqual({
    error:
      'fileSystemAccess must specify root "." and boolean allowRead/allowWrite values',
    errorCode: 'E_UNKNOWN',
    sessionId: '',
    status: 'failed',
    trace: [],
  })
})

test('returns failed prompt details instead of losing the task', async () => {
  const task: ChatTask = {
    ...completedTask('failed-task'),
    events: [
      {
        id: 'error-1',
        message: 'Model request failed',
        timestamp: '2026-07-14T00:00:00.000Z',
        type: 'error',
      },
    ],
    status: 'failed',
  }
  const api = {
    async createTask() {
      return task
    },
    async listModels() {
      return [
        {
          available: true,
          id: 'test-model',
          label: 'Test model',
          planEligible: true,
        },
      ]
    },
  } as unknown as ChatApi
  const commands = createHeadlessChatCommands(async () => api)

  const result = await commands.runPrompt('Fix the tests')

  expect(result).toEqual({
    error: 'Model request failed',
    errorCode: 'E_UNKNOWN',
    sessionId: expect.stringMatching(sessionIdRegex),
    status: 'failed',
    task,
    trace: [],
  })
})

test('returns machine-readable backend error codes', async () => {
  const error = Object.assign(new Error('You must log in to continue.'), {
    code: 'E_NO_ACCESS_TOKEN_PROVIDED',
  })
  const api = {
    async listModels() {
      throw error
    },
  } as unknown as ChatApi
  const commands = createHeadlessChatCommands(async () => api)

  const result = await commands.runPrompt('Fix the tests')

  expect(result).toEqual({
    error: 'You must log in to continue.',
    errorCode: 'E_NO_ACCESS_TOKEN_PROVIDED',
    sessionId: '',
    status: 'failed',
    trace: [],
  })
})

test('delivers trace messages before the headless task finishes', async () => {
  const traceMessage = {
    content: 'Inspect the control curve',
    role: 'user' as const,
    timestamp: 1,
  }
  const onTrace = jest.fn<(message: ChatTraceMessage) => void>()
  const api = {
    async createTask(
      _message: string,
      _modelId: string,
      options?: {
        readonly onTrace?: (message: unknown) => void | Promise<void>
      },
    ) {
      await options?.onTrace?.(traceMessage)
      expect(onTrace).toHaveBeenCalledWith(traceMessage)
      return completedTask('task-1')
    },
    async listModels() {
      return [
        {
          available: true,
          id: 'test-model',
          label: 'Test model',
          planEligible: true,
        },
      ]
    },
  } as unknown as ChatApi
  const commands = createHeadlessChatCommands(async () => api)

  const result = await commands.runPrompt(
    'Inspect the control curve',
    'test-model',
    undefined,
    undefined,
    onTrace,
  )

  expect(result.status).toBe('completed')
  expect(result.trace).toEqual([traceMessage])
})

test('identifies an unavailable connected Claude model', async () => {
  const api = {
    listModels: jest.fn(async () => []),
  } as unknown as ChatApi
  const commands = createHeadlessChatCommands(async () => api)

  const result = await commands.runPrompt('Inspect the curve', 'claude/opus')

  expect(result).toMatchObject({
    error: expect.stringContaining('Settings → Connected Accounts'),
    errorCode: 'E_CLAUDE_MODEL_UNAVAILABLE',
    status: 'failed',
  })
})

import type { AgentFileSystemAccess } from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import type { ChatApi, ChatTask, ChatTraceMessage } from '../ChatApi/ChatApi.ts'
import {
  createDefaultChatApi,
  type DefaultChatApiOptions,
} from '../DefaultChatApi/DefaultChatApi.ts'

type OnTrace = (message: ChatTraceMessage) => void | Promise<void>

interface HeadlessChatSession {
  readonly api: ChatApi
  readonly modelId: string
  readonly task?: ChatTask
  readonly trace: ChatTraceMessage[]
}

type MutableHeadlessChatSession = {
  -readonly [Key in keyof HeadlessChatSession]: HeadlessChatSession[Key]
}

export interface HeadlessChatRunResult {
  readonly error?: string
  readonly errorCode?: string
  readonly sessionId: string
  readonly status: 'completed' | 'failed'
  readonly task?: ChatTask
  readonly trace: readonly ChatTraceMessage[]
}

export interface HeadlessChatCommands {
  readonly createSession: (
    requestedModelId?: unknown,
    fileSystemAccess?: unknown,
    accessToken?: unknown,
  ) => Promise<string>
  readonly runPrompt: (
    message: unknown,
    requestedModelId?: unknown,
    fileSystemAccess?: unknown,
    accessToken?: unknown,
    onTrace?: OnTrace,
    subagentLimit?: unknown,
  ) => Promise<HeadlessChatRunResult>
  readonly sendMessage: (
    sessionIdOrMessage: unknown,
    message?: unknown,
  ) => Promise<ChatTask>
}

type CreateChatApi = (options?: DefaultChatApiOptions) => Promise<ChatApi>

const getString = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`${name} must be a non-empty string`)
  }
  return value.trim()
}

const getOptionalString = (
  value: unknown,
  name: string,
): string | undefined => {
  if (value === undefined || value === '') {
    return undefined
  }
  return getString(value, name)
}

const getErrorCode = (error: unknown): string => {
  if (!error || typeof error !== 'object') {
    return 'E_UNKNOWN'
  }
  const { code } = error as Readonly<Record<string, unknown>>
  return typeof code === 'string' && code ? code : 'E_UNKNOWN'
}

const getFileSystemAccess = (
  value: unknown,
): AgentFileSystemAccess | undefined => {
  if (value === undefined) {
    return undefined
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('fileSystemAccess must be an object')
  }
  const access = value as Readonly<Record<string, unknown>>
  if (
    access.root !== '.' ||
    typeof access.allowRead !== 'boolean' ||
    typeof access.allowWrite !== 'boolean'
  ) {
    throw new TypeError(
      'fileSystemAccess must specify root "." and boolean allowRead/allowWrite values',
    )
  }
  return {
    allowRead: access.allowRead || access.allowWrite,
    allowWrite: access.allowWrite,
    root: '.',
  }
}

export const createHeadlessChatCommands = (
  createChatApi: CreateChatApi = createDefaultChatApi,
): HeadlessChatCommands => {
  const sessions = new Map<string, MutableHeadlessChatSession>()
  let activeSessionId = ''
  let nextSessionId = 1

  const createSession = async (
    requestedModelId?: unknown,
    fileSystemAccessValue?: unknown,
    accessTokenValue?: unknown,
    subagentLimit?: number,
  ): Promise<string> => {
    const fileSystemAccess = getFileSystemAccess(fileSystemAccessValue)
    const accessToken = getOptionalString(accessTokenValue, 'accessToken')
    const api = await createChatApi({
      ...(accessToken && { accessToken }),
      computerUseEnabled: false,
      ...(fileSystemAccess && { fileSystemAccess }),
      ...(subagentLimit && { subagentLimit }),
    })
    const models = await api.listModels()
    const modelId =
      typeof requestedModelId === 'string' ? requestedModelId.trim() : ''
    const model = modelId
      ? models.find(
          (item) => item.id === modelId && item.available && item.planEligible,
        )
      : models.find((item) => item.available && item.planEligible)
    if (!model) {
      if (modelId.startsWith('claude/')) {
        throw Object.assign(
          new Error(
            `Connected Claude model ${modelId} is unavailable. Check the Claude connection in LVCE Settings → Connected Accounts and confirm the model is available to that API key.`,
          ),
          { code: 'E_CLAUDE_MODEL_UNAVAILABLE' },
        )
      }
      throw new Error(
        modelId
          ? `Chat model is not available: ${modelId}`
          : 'No available chat model was found',
      )
    }
    const id = `session-${Date.now()}-${nextSessionId++}`
    sessions.set(id, { api, modelId: model.id, trace: [] })
    activeSessionId = id
    return id
  }

  const sendMessage = async (
    sessionIdOrMessage: unknown,
    messageValue?: unknown,
    onTrace?: OnTrace,
  ): Promise<ChatTask> => {
    const hasExplicitSession = messageValue !== undefined
    const sessionId = hasExplicitSession
      ? getString(sessionIdOrMessage, 'sessionId')
      : activeSessionId
    const message = getString(
      hasExplicitSession ? messageValue : sessionIdOrMessage,
      'message',
    )
    const session = sessions.get(sessionId)
    if (!session) {
      throw new Error(`Headless chat session was not found: ${sessionId}`)
    }
    const options = {
      onTrace(traceMessage: ChatTraceMessage): void | Promise<void> {
        session.trace.push(traceMessage)
        return onTrace?.(traceMessage)
      },
    }
    const task = session.task
      ? await session.api.sendMessage(session.task, message, options)
      : await session.api.createTask(message, session.modelId, options)
    session.task = task
    if (task.status !== 'completed') {
      const error = task.events.find((event) => event.type === 'error')
      throw Object.assign(
        new Error(
          error?.message || `Chat task ended with status ${task.status}`,
        ),
        error?.code && { code: error.code },
      )
    }
    return task
  }

  const runPrompt = async (
    messageValue: unknown,
    requestedModelId?: unknown,
    fileSystemAccess?: unknown,
    accessToken?: unknown,
    onTrace?: OnTrace,
    subagentLimit?: unknown,
  ): Promise<HeadlessChatRunResult> => {
    let sessionId = ''
    try {
      if (
        subagentLimit !== undefined &&
        (typeof subagentLimit !== 'number' ||
          !Number.isSafeInteger(subagentLimit) ||
          subagentLimit < 1 ||
          subagentLimit > 8)
      ) {
        throw new TypeError('--subagents must be an integer from 1 to 8')
      }
      const message = getString(messageValue, 'message')
      sessionId = await createSession(
        requestedModelId,
        fileSystemAccess,
        accessToken,
        subagentLimit,
      )
      const task = await sendMessage(sessionId, message, onTrace)
      const session = sessions.get(sessionId)
      return {
        sessionId,
        status: 'completed',
        task,
        trace: session ? [...session.trace] : [],
      }
    } catch (error) {
      const session = sessions.get(sessionId)
      return {
        error: error instanceof Error ? error.message : String(error),
        errorCode: getErrorCode(error),
        sessionId,
        status: 'failed',
        ...(session?.task && { task: session.task }),
        trace: session ? [...session.trace] : [],
      }
    }
  }

  return {
    createSession,
    runPrompt,
    sendMessage,
  }
}

export const headlessChatCommands = createHeadlessChatCommands()

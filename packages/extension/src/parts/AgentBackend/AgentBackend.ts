/* eslint-disable @typescript-eslint/prefer-readonly-parameter-types */
import type { AgentToolCall, AgentToolDefinition, AgentToolModelOutput } from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import type { ChatAllowance, ChatImageAttachment, ChatModel, ChatTokenUsage } from '../ChatApi/ChatApi.ts'

export interface AgentInputMessage {
  readonly attachments?: readonly ChatImageAttachment[]
  readonly content: string
  // Set when the content also contains text the user did not write, such as the
  // workspace context. Otherwise the content itself is checked.
  readonly requestsImage?: boolean
  readonly role: 'user'
}

export interface AgentToolOutput {
  readonly callId: string
  readonly output: AgentToolModelOutput | string
  readonly type: 'function-call-output'
}

export type AgentInput = AgentInputMessage | AgentToolOutput

export interface AgentStepOptions {
  readonly input: readonly AgentInput[]
  readonly modelId: string
  readonly onImageGenerationStart?: () => void | Promise<void>
  readonly onTextDelta: (delta: string) => void | Promise<void>
  readonly previousResponseId?: string
  readonly responseHistory?: readonly Readonly<Record<string, unknown>>[]
  readonly signal?: AbortSignal
  readonly thinkingMode?: 'low' | 'medium' | 'high'
  readonly tools: readonly AgentToolDefinition[]
}

export interface AgentStepResult {
  readonly images?: readonly ChatImageAttachment[]
  readonly responseHistory?: readonly Readonly<Record<string, unknown>>[]
  readonly responseId: string
  readonly text: string
  readonly toolCalls: readonly AgentToolCall[]
  readonly usage?: ChatTokenUsage | undefined
}

export interface AgentBackend {
  readonly generateTitle?: (message: string, modelId: string) => Promise<string>
  readonly getAllowance?: (modelId: string) => Promise<ChatAllowance | undefined>
  readonly listModels: () => Promise<readonly ChatModel[]>
  readonly runStep: (options: AgentStepOptions) => Promise<AgentStepResult>
}

export const isConnectedClaudeModel = (id: string): boolean => id.startsWith('claude/')

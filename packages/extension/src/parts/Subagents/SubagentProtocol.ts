import type { AgentToolDefinition } from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import type { AgentStepOptions } from '../AgentBackend/AgentBackend.ts'

export type WorkerStep = Omit<
  AgentStepOptions,
  'modelId' | 'onImageGenerationStart' | 'onTextDelta' | 'signal' | 'tools'
>

export interface SubagentRequest {
  readonly id: string
  readonly modelId: string
  readonly prompt: string
  readonly tools: readonly AgentToolDefinition[]
  readonly workspaceContext: string
}

export interface SubagentResult {
  readonly output: string
  readonly status: 'completed' | 'failed'
}

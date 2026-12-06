// cspell:words ollama lmstudio qwen
import { expect, jest, test } from '@jest/globals'
import type { AgentBackend } from '../src/parts/AgentBackend/AgentBackend.ts'
import type { CustomProvider } from '../src/parts/CustomProviders/CustomProviders.ts'
import { createProviderRoutingBackend } from '../src/parts/ProviderRoutingBackend/ProviderRoutingBackend.ts'

const ollama: CustomProvider = {
  baseUrl: 'http://localhost:11434',
  headers: {},
  id: 'ollama',
  kind: 'ollama',
  name: 'Ollama',
}

const lvceModel = {
  available: true,
  id: 'gpt-6-luna',
  label: 'GPT-6 Luna',
  planEligible: true,
}

const createBackend = (
  overrides: Partial<AgentBackend> = {},
): AgentBackend => ({
  getAllowance: jest.fn<NonNullable<AgentBackend['getAllowance']>>(
    async () => ({ windows: [] }),
  ),
  listModels: jest.fn<AgentBackend['listModels']>(async () => [lvceModel]),
  runStep: jest.fn<AgentBackend['runStep']>(async () => ({
    responseId: 'lvce',
    text: 'lvce',
    toolCalls: [],
  })),
  ...overrides,
})

test('keeps the Lvce backend unchanged without providers', () => {
  const backend = createBackend()

  expect(createProviderRoutingBackend(backend, [])).toBe(backend)
})

test('merges provider models after Lvce models', async () => {
  const providerModel = {
    available: true,
    id: 'custom/ollama/llama3',
    label: 'llama3 · Ollama',
    planEligible: true,
  }
  const backend = createProviderRoutingBackend(createBackend(), [
    {
      backend: createBackend({ listModels: async () => [providerModel] }),
      provider: ollama,
    },
  ])

  await expect(backend.listModels()).resolves.toEqual([
    lvceModel,
    providerModel,
  ])
})

test('shows an unreachable provider as a disabled picker entry', async () => {
  const backend = createProviderRoutingBackend(createBackend(), [
    {
      backend: createBackend({
        async listModels() {
          throw new Error('Could not reach Ollama')
        },
      }),
      provider: ollama,
    },
  ])

  await expect(backend.listModels()).resolves.toEqual([
    lvceModel,
    {
      available: false,
      id: 'custom/ollama/',
      label: 'Ollama',
      planEligible: true,
      unavailableReason: 'Could not reach Ollama',
    },
  ])
})

test('keeps provider models when the Lvce backend is unavailable', async () => {
  const providerModel = {
    available: true,
    id: 'custom/ollama/llama3',
    label: 'llama3 · Ollama',
    planEligible: true,
  }
  const backend = createProviderRoutingBackend(
    createBackend({
      async listModels() {
        throw new Error('Could not load models (500): down')
      },
    }),
    [
      {
        backend: createBackend({ listModels: async () => [providerModel] }),
        provider: ollama,
      },
    ],
  )

  await expect(backend.listModels()).resolves.toEqual([providerModel])
})

test('reports the Lvce error when no provider model is usable', async () => {
  const backend = createProviderRoutingBackend(
    createBackend({
      async listModels() {
        throw new Error('Could not load models (500): down')
      },
    }),
    [
      {
        backend: createBackend({
          async listModels() {
            throw new Error('Could not reach Ollama')
          },
        }),
        provider: ollama,
      },
    ],
  )

  await expect(backend.listModels()).rejects.toThrow(
    'Could not load models (500): down',
  )
})

test('routes steps and allowance by model id', async () => {
  const lvce = createBackend()
  const local = createBackend({
    runStep: jest.fn<AgentBackend['runStep']>(async () => ({
      responseId: '',
      text: 'local',
      toolCalls: [],
    })),
  })
  const backend = createProviderRoutingBackend(lvce, [
    { backend: local, provider: ollama },
  ])
  const step = {
    input: [],
    onTextDelta: (): void => {},
    tools: [],
  }

  await expect(
    backend.runStep({ ...step, modelId: 'custom/ollama/llama3' }),
  ).resolves.toMatchObject({ text: 'local' })
  await expect(
    backend.runStep({ ...step, modelId: 'gpt-6-luna' }),
  ).resolves.toMatchObject({ text: 'lvce' })
  await expect(
    backend.runStep({ ...step, modelId: 'custom/removed/model' }),
  ).rejects.toThrow('The model provider "removed" is not configured.')
  await expect(
    backend.getAllowance?.('custom/ollama/llama3'),
  ).resolves.toBeUndefined()
  expect(lvce.getAllowance).not.toHaveBeenCalled()
  await expect(backend.getAllowance?.('gpt-6-luna')).resolves.toEqual({
    windows: [],
  })
})

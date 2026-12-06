// cspell:words ollama lmstudio qwen
import { expect, jest, test } from '@jest/globals'
import {
  getProviderApiKeySecretName,
  isSameCustomProviders,
  parseCustomModelId,
  parseCustomProviders,
} from '../src/parts/CustomProviders/CustomProviders.ts'
import {
  clearProviderApiKey,
  type ProviderApiKeyHost,
  setProviderApiKey,
} from '../src/parts/ProviderApiKeys/ProviderApiKeys.ts'

test('parses provider settings with defaults for local servers', () => {
  expect(
    parseCustomProviders([
      { id: 'ollama', kind: 'ollama' },
      { id: 'lmstudio', kind: 'lmstudio', name: 'My LM Studio' },
      {
        apiKeyHeader: 'api-key',
        baseUrl: 'https://api.example.com/v1/',
        headers: { 'bad header': 'x', number: 1, 'X-Team': 'editor' },
        id: 'example',
        models: ['a', 'a', ' ', 'b'],
        name: 'Example',
      },
    ]),
  ).toEqual([
    {
      baseUrl: 'http://localhost:11434',
      headers: {},
      id: 'ollama',
      kind: 'ollama',
      name: 'Ollama',
    },
    {
      baseUrl: 'http://localhost:1234/v1',
      headers: {},
      id: 'lmstudio',
      kind: 'lmstudio',
      name: 'My LM Studio',
    },
    {
      apiKeyHeader: 'api-key',
      baseUrl: 'https://api.example.com/v1',
      headers: { 'X-Team': 'editor' },
      id: 'example',
      kind: 'openai-compatible',
      models: ['a', 'b'],
      name: 'Example',
    },
  ])
})

test('ignores invalid and duplicate providers', () => {
  expect(parseCustomProviders('')).toEqual([])
  expect(
    parseCustomProviders([
      { id: 'no-url' },
      { baseUrl: 'file:///etc/passwd', id: 'file' },
      { baseUrl: 'https://a.example', id: 'bad/id' },
      { baseUrl: 'https://a.example', id: 'x', kind: 'unknown' },
      { baseUrl: 'https://a.example', id: 'dup' },
      { baseUrl: 'https://b.example', id: 'dup' },
    ]),
  ).toEqual([
    {
      baseUrl: 'https://a.example',
      headers: {},
      id: 'dup',
      kind: 'openai-compatible',
      name: 'OpenAI-compatible',
    },
  ])
})

test('parses provider-qualified model ids', () => {
  expect(parseCustomModelId('custom/ollama/library/llama3:8b')).toEqual({
    model: 'library/llama3:8b',
    providerId: 'ollama',
  })
  expect(parseCustomModelId('custom/ollama/')).toBeUndefined()
  expect(parseCustomModelId('openrouter/x/y')).toBeUndefined()
})

test('detects changed API keys without serializing providers', () => {
  const provider = {
    baseUrl: 'http://localhost:11434',
    headers: {},
    id: 'ollama',
    kind: 'ollama' as const,
    name: 'Ollama',
  }

  expect(isSameCustomProviders(undefined, [])).toBe(true)
  expect(isSameCustomProviders([provider], [{ ...provider }])).toBe(true)
  expect(
    isSameCustomProviders([provider], [{ ...provider, apiKey: 'new' }]),
  ).toBe(false)
  expect(
    isSameCustomProviders([provider], [{ ...provider, headers: { A: 'b' } }]),
  ).toBe(false)
})

const createKeyHost = (
  providers: unknown = [
    { id: 'ollama', kind: 'ollama' },
    { baseUrl: 'https://api.example.com/v1', id: 'example' },
  ],
): ProviderApiKeyHost & {
  readonly deleteSecret: jest.Mock<ProviderApiKeyHost['deleteSecret']>
  readonly showQuickInput: jest.Mock<ProviderApiKeyHost['showQuickInput']>
  readonly showQuickPick: jest.Mock<ProviderApiKeyHost['showQuickPick']>
  readonly storeSecret: jest.Mock<ProviderApiKeyHost['storeSecret']>
} => ({
  deleteSecret: jest.fn<ProviderApiKeyHost['deleteSecret']>(async () => {}),
  getPreference: async () => providers,
  showQuickInput: jest.fn<ProviderApiKeyHost['showQuickInput']>(
    async () => ' sk-entered ',
  ),
  showQuickPick: jest.fn<ProviderApiKeyHost['showQuickPick']>(
    async () => 'example',
  ),
  storeSecret: jest.fn<ProviderApiKeyHost['storeSecret']>(async () => {}),
})

test('stores provider API keys only in secret storage', async () => {
  const host = createKeyHost()

  await setProviderApiKey({}, host)

  expect(host.showQuickPick).toHaveBeenCalledWith({
    items: [
      {
        description: 'http://localhost:11434',
        label: 'Ollama',
        value: 'ollama',
      },
      {
        description: 'https://api.example.com/v1',
        label: 'OpenAI-compatible',
        value: 'example',
      },
    ],
    placeholder: 'Select a model provider',
  })
  expect(host.storeSecret).toHaveBeenCalledWith(
    getProviderApiKeySecretName('example'),
    'sk-entered',
  )
  expect(getProviderApiKeySecretName('example')).toBe(
    'chat2.provider.example.apiKey',
  )
})

test('accepts provider and key arguments and clears empty keys', async () => {
  const host = createKeyHost()

  await setProviderApiKey({ apiKey: 'sk-direct', providerId: 'ollama' }, host)
  await setProviderApiKey({ apiKey: '', providerId: 'ollama' }, host)
  await clearProviderApiKey({ providerId: 'example' }, host)

  expect(host.showQuickPick).not.toHaveBeenCalled()
  expect(host.showQuickInput).not.toHaveBeenCalled()
  expect(host.storeSecret).toHaveBeenCalledWith(
    'chat2.provider.ollama.apiKey',
    'sk-direct',
  )
  expect(host.deleteSecret.mock.calls).toEqual([
    ['chat2.provider.ollama.apiKey'],
    ['chat2.provider.example.apiKey'],
  ])
})

test('does not store keys for unknown or cancelled providers', async () => {
  const host = createKeyHost()
  host.showQuickPick.mockResolvedValueOnce(undefined)

  await setProviderApiKey({}, host)
  await expect(
    setProviderApiKey({ apiKey: 'key', providerId: 'missing' }, host),
  ).rejects.toThrow('The model provider "missing" is not configured.')
  await expect(
    setProviderApiKey({ apiKey: 'key' }, createKeyHost([])),
  ).rejects.toThrow('No model providers are configured.')
  expect(host.storeSecret).not.toHaveBeenCalled()
})

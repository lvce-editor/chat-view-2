// cspell:words ollama lmstudio qwen
import { expect, jest, test } from '@jest/globals'
import { resolveBackendConfiguration } from '../src/parts/BackendConfiguration/BackendConfiguration.ts'

type BackendConfigurationHost = NonNullable<
  Parameters<typeof resolveBackendConfiguration>[0]
>

const createHost = ({
  accessToken = 'editor-token',
  backendUrl = 'https://lvce-editor.dev',
  configuredBackendUrl = '',
  openAiWebSearch = true,
  responseMethod = 'default',
  supportsStreaming = false,
  titleModelId = 'gpt-6-luna',
  useMockBackend = false,
}: {
  readonly accessToken?: string
  readonly backendUrl?: string
  readonly configuredBackendUrl?: string
  readonly openAiWebSearch?: boolean
  readonly responseMethod?: string
  readonly supportsStreaming?: boolean
  readonly titleModelId?: string
  readonly useMockBackend?: boolean
} = {}): BackendConfigurationHost => {
  const executeCommand = jest.fn(async (id: string): Promise<unknown> => {
    if (id === 'Layout.getBackendUrl') {
      return backendUrl
    }
    throw new Error(`Unexpected command: ${id}`)
  })
  return {
    executeCommand,
    getAccessToken: jest.fn(async () => accessToken),
    getPreference: jest.fn(async (key: string) => {
      if (key === 'chat2.responseMethod') {
        return responseMethod
      }
      if (key === 'chat2.supportsStreaming') {
        return supportsStreaming
      }
      if (key === 'chat2.openAiWebSearch') {
        return openAiWebSearch
      }
      if (key === 'chat2.titleModelId') {
        return titleModelId
      }
      return key === 'chat2.useMockBackend'
        ? useMockBackend
        : configuredBackendUrl
    }),
  }
}

test('uses the editor backend and authentication by default', async () => {
  const host = createHost()

  await expect(resolveBackendConfiguration(host)).resolves.toEqual({
    accessToken: 'editor-token',
    accountStorage: true,
    baseUrl: 'https://lvce-editor.dev',
    openAiWebSearch: true,
    refreshAccessToken: expect.any(Function),
    responseMethod: 'http',
    titleModelId: 'gpt-6-luna',
  })
  expect(host.getPreference).toHaveBeenCalledWith('chat2.backendUrl')
  expect(host.executeCommand).toHaveBeenCalledWith('Layout.getBackendUrl')
  expect(host.getAccessToken).toHaveBeenCalledWith({
    refresh: 'if-needed',
  })
})

test('uses editor authentication for an equivalent configured backend URL', async () => {
  const host = createHost({
    backendUrl: 'https://lvce-editor.dev/',
    configuredBackendUrl: 'https://lvce-editor.dev',
  })

  await expect(resolveBackendConfiguration(host)).resolves.toEqual({
    accessToken: 'editor-token',
    accountStorage: true,
    baseUrl: 'https://lvce-editor.dev',
    openAiWebSearch: true,
    refreshAccessToken: expect.any(Function),
    responseMethod: 'http',
    titleModelId: 'gpt-6-luna',
  })
})

test.each(['default', 'http', 'invalid'])(
  'uses HTTP for the %s response method preference, including the editor backend',
  async (responseMethod) => {
    const host = createHost({ responseMethod })
    const configuration = await resolveBackendConfiguration(host)

    expect(configuration.responseMethod).toBe('http')
    expect(configuration.accessToken).toBe('editor-token')
  },
)

test('ignores the legacy streaming preference when selecting the transport', async () => {
  const configuration = await resolveBackendConfiguration(
    createHost({ supportsStreaming: true }),
  )

  expect(configuration.responseMethod).toBe('http')
})

test('prefers prompt authentication for the editor backend', async () => {
  const host = createHost()

  await expect(
    resolveBackendConfiguration(host, 'prompt-access-token'),
  ).resolves.toEqual({
    accessToken: 'prompt-access-token',
    accountStorage: true,
    baseUrl: 'https://lvce-editor.dev',
    openAiWebSearch: true,
    refreshAccessToken: expect.any(Function),
    responseMethod: 'http',
    titleModelId: 'gpt-6-luna',
  })
  expect(host.getAccessToken).not.toHaveBeenCalled()
})

test('does not expose editor authentication to a custom backend', async () => {
  const host = createHost({
    configuredBackendUrl: 'https://backend.example.com',
  })

  await expect(
    resolveBackendConfiguration(host, 'editor-access-token'),
  ).resolves.toEqual({
    accessToken: '',
    baseUrl: 'https://backend.example.com',
    openAiWebSearch: true,
    responseMethod: 'http',
    titleModelId: 'gpt-6-luna',
  })
  expect(host.getAccessToken).not.toHaveBeenCalled()
})

test('uses the deterministic mock backend when explicitly configured', async () => {
  const host = createHost({ useMockBackend: true })

  await expect(resolveBackendConfiguration(host)).resolves.toEqual({
    accessToken: '',
    baseUrl: '',
    openAiWebSearch: true,
    responseMethod: 'http',
    titleModelId: 'gpt-6-luna',
    useMockBackend: true,
  })
  expect(host.getAccessToken).not.toHaveBeenCalled()
})

test('falls back to the mock backend when editor configuration is unavailable', async () => {
  const host = {
    executeCommand: jest.fn(async () => {
      throw new Error('Command unavailable')
    }),
    getAccessToken: jest.fn(async () => {
      throw new Error('Auth unavailable')
    }),
    getPreference: jest.fn(async () => {
      throw new Error('Preferences unavailable')
    }),
  }

  await expect(resolveBackendConfiguration(host)).resolves.toEqual({
    accessToken: '',
    baseUrl: '',
    openAiWebSearch: true,
    responseMethod: 'http',
    titleModelId: 'gpt-6-luna',
  })
})

test('uses WebSockets for a custom backend only when explicitly configured', async () => {
  const host = createHost({
    configuredBackendUrl: 'https://backend.example.com',
    responseMethod: 'websocket',
    titleModelId: 'gpt-6-luna',
  })

  await expect(resolveBackendConfiguration(host)).resolves.toEqual({
    accessToken: '',
    baseUrl: 'https://backend.example.com',
    openAiWebSearch: true,
    responseMethod: 'websocket',
    titleModelId: 'gpt-6-luna',
  })
  expect(host.getPreference).toHaveBeenCalledWith('chat2.responseMethod')
})

test('requires login only for the editor backend without an access token', async () => {
  await expect(
    resolveBackendConfiguration(createHost({ accessToken: '' })),
  ).resolves.toEqual({
    accessToken: '',
    accountStorage: true,
    baseUrl: 'https://lvce-editor.dev',
    loginRequired: true,
    openAiWebSearch: true,
    refreshAccessToken: expect.any(Function),
    responseMethod: 'http',
    titleModelId: 'gpt-6-luna',
  })
})

test('forces refresh only through the editor backend configuration', async () => {
  const host = createHost()
  const configuration = await resolveBackendConfiguration(host)
  await expect(configuration.refreshAccessToken?.()).resolves.toBe(
    'editor-token',
  )
  expect(host.getAccessToken).toHaveBeenLastCalledWith({ refresh: 'always' })
  const custom = await resolveBackendConfiguration(
    createHost({ configuredBackendUrl: 'https://custom.example' }),
  )
  expect(custom.refreshAccessToken).toBeUndefined()
})

test('shares one refresh so a rotated refresh token is never reused', async () => {
  const host = createHost({ accessToken: 'expired-token' })
  const renewal = Promise.withResolvers<string>()
  const refreshModes: string[] = []
  const configuration = await resolveBackendConfiguration({
    ...host,
    async getAccessToken(options) {
      refreshModes.push(options.refresh)
      return options.refresh === 'always' ? renewal.promise : 'expired-token'
    },
  })
  const backendRefresh = configuration.refreshAccessToken?.('expired-token')
  const storeRefresh = configuration.refreshAccessToken?.('expired-token')
  renewal.resolve('fresh-token')
  await expect(Promise.all([backendRefresh, storeRefresh])).resolves.toEqual([
    'fresh-token',
    'fresh-token',
  ])
  // A client that still held the old token reuses the renewed one.
  await expect(
    configuration.refreshAccessToken?.('expired-token'),
  ).resolves.toBe('fresh-token')
  expect(refreshModes).toEqual(['if-needed', 'always'])
})

test('preserves an explicit false web-search preference', async () => {
  const configuration = await resolveBackendConfiguration(
    createHost({ openAiWebSearch: false }),
  )

  expect(configuration.openAiWebSearch).toBe(false)
})

test('uses the selected title model and rejects unsupported model values', async () => {
  await expect(
    resolveBackendConfiguration(createHost({ titleModelId: 'gpt-5.6-luna' })),
  ).resolves.toMatchObject({ titleModelId: 'gpt-5.6-luna' })
  await expect(
    resolveBackendConfiguration(createHost({ titleModelId: 'gpt-5.6-sol' })),
  ).resolves.toMatchObject({ titleModelId: 'gpt-6-luna' })
})

test('resolves configured providers with API keys from secret storage', async () => {
  const host = createHost()
  const getSecret = jest.fn(async (key: string) =>
    key === 'chat2.provider.example.apiKey' ? ' sk-secret ' : undefined,
  )
  const { getPreference } = host
  const providerHost: BackendConfigurationHost = {
    ...host,
    getPreference: async (key: string) =>
      key === 'chat2.providers'
        ? [
            { baseUrl: 'https://api.example.com/v1', id: 'example' },
            { id: 'ollama', kind: 'ollama' },
          ]
        : getPreference(key),
    getSecret,
  }

  const configuration = await resolveBackendConfiguration(providerHost)

  expect(configuration.providers).toEqual([
    {
      apiKey: 'sk-secret',
      baseUrl: 'https://api.example.com/v1',
      headers: {},
      id: 'example',
      kind: 'openai-compatible',
      name: 'OpenAI-compatible',
    },
    {
      baseUrl: 'http://localhost:11434',
      headers: {},
      id: 'ollama',
      kind: 'ollama',
      name: 'Ollama',
    },
  ])
  expect(configuration.baseUrl).toBe('https://lvce-editor.dev')
  expect(getSecret.mock.calls).toEqual([
    ['chat2.provider.example.apiKey'],
    ['chat2.provider.ollama.apiKey'],
  ])
})

test('uses providers without keys when secret storage is unavailable', async () => {
  const host = createHost()
  const { getPreference } = host
  const configuration = await resolveBackendConfiguration({
    ...host,
    getPreference: async (key: string) =>
      key === 'chat2.providers'
        ? [{ id: 'ollama', kind: 'ollama' }]
        : getPreference(key),
    getSecret: async () => {
      throw new Error('Secret storage is unavailable')
    },
  })

  expect(configuration.providers).toEqual([
    expect.not.objectContaining({ apiKey: expect.anything() }),
  ])
})

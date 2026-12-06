/* eslint-disable unicorn/no-await-expression-member */
/* eslint-disable unicorn/max-nested-calls */
import type { AgentDiagnosticsProvider } from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import { expect, jest, test } from '@jest/globals'
import {
  createAgentToolHost,
  getLineChanges,
  getWorkspaceContextLabel,
  getWorkspaceRelativePath,
} from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'

test.each([
  ['', 'first\nsecond\n', { additions: 2, deletions: 0 }],
  ['before', 'after', { additions: 1, deletions: 1 }],
  [
    'unchanged\nbefore\ncontext',
    'unchanged\nafter\ncontext',
    { additions: 1, deletions: 1 },
  ],
  ['first\nsecond', 'first\ninserted\nsecond', { additions: 1, deletions: 0 }],
])(
  'counts changed lines in an applied patch',
  (
    oldText,
    newText,
    expected: Readonly<{ additions: number; deletions: number }>,
  ) => {
    expect(getLineChanges(oldText, newText)).toEqual(expected)
  },
)

test('gets a portable workspace-relative display path from a file uri', () => {
  expect(
    getWorkspaceRelativePath(
      'file:///C:/Users/Test/workspace/',
      'file:///C:/Users/Test/workspace/src/hello%20world.ts',
    ),
  ).toBe('src/hello world.ts')
})

test.each([
  'file:///workspace/../outside',
  'file:///other/file.ts',
  'https://example.com/workspace/file.ts',
  'file:///workspace/.git/config',
])('rejects uri outside the workspace %s', (uri) => {
  expect(() => getWorkspaceRelativePath('file:///workspace/', uri)).toThrow(
    'URI must stay inside the workspace',
  )
})

test.each(['file:///workspace/', 'memfs:///workspace/'])(
  'includes the current workspace uri %s in the context',
  (uri) => {
    expect(getWorkspaceContextLabel(uri)).toBe(
      `Current workspace URI: ${uri}\nWorkspace file tools use absolute URIs, and only URIs inside this workspace are valid.`,
    )
  },
)

test('uses uri arguments for file tools', async () => {
  const definitions = await createAgentToolHost().getDefinitions()
  const readFile = definitions.find(({ name }) => name === 'read_file')
  const applyPatch = definitions.find(({ name }) => name === 'apply_patch')

  expect(readFile?.inputSchema).toEqual(
    expect.objectContaining({
      properties: expect.objectContaining({ uri: expect.any(Object) }),
      required: ['uri'],
    }),
  )
  expect(readFile?.inputSchema).not.toEqual(
    expect.objectContaining({
      properties: expect.objectContaining({ path: expect.anything() }),
    }),
  )
  expect(applyPatch?.inputSchema).toEqual(
    expect.objectContaining({
      properties: expect.objectContaining({ uri: expect.any(Object) }),
      required: ['uri', 'oldText', 'newText'],
    }),
  )
})

test('get_workspace_uri returns the current workspace uri', async () => {
  const workspaceUriProvider = jest.fn(async () => 'file:///workspace')
  const host = createAgentToolHost({ workspaceUriProvider })

  await expect(
    host.execute({
      arguments: '{}',
      callId: 'call-1',
      name: 'get_workspace_uri',
    }),
  ).resolves.toEqual({
    content: 'file:///workspace/',
    isError: false,
  })
  expect(workspaceUriProvider).toHaveBeenCalledTimes(1)
})

test.each(['read_file', 'apply_patch'])(
  '%s gives a workspace URI example when passed a bare file path',
  async (name) => {
    const host = createAgentToolHost({
      workspaceUriProvider: async () => 'file:///home/user/my%20project',
    })

    await expect(
      host.execute({
        arguments: JSON.stringify({
          uri: '/home/user/my project/src/example.ts',
          ...(name === 'apply_patch' && {
            newText: 'after',
            oldText: 'before',
          }),
        }),
        callId: 'call-1',
        name,
      }),
    ).resolves.toEqual({
      content: expect.stringContaining(
        'in the "uri" argument, for example "file:///home/user/my%20project/src/example.ts"',
      ),
      isError: true,
    })
  },
)

test('provides useful context when workspace access is unavailable', async () => {
  const readDirWithFileTypes = jest.fn(async () => [])
  const host = createAgentToolHost({
    fileSystem: {
      exists: async () => false,
      readDirWithFileTypes,
      readFile: async () => '',
      remove: async () => {},
      writeFile: async () => {},
    },
  })

  await expect(host.getWorkspaceContext()).resolves.toContain(
    'Answer general questions without workspace access.',
  )
  await expect(host.getWorkspaceContext()).resolves.toContain(
    'Workspace tools require an open workspace.',
  )
  expect(readDirWithFileTypes).not.toHaveBeenCalled()
})

test('reports a clear error when a workspace tool is used without a workspace', async () => {
  const host = createAgentToolHost()

  await expect(
    host.execute({
      arguments: JSON.stringify({ query: 'json' }),
      callId: 'call-1',
      name: 'search_workspace',
    }),
  ).resolves.toEqual({
    content: 'Workspace access is unavailable',
    isError: true,
  })
})

test('removes commands and diagnostics from the catalog when their secure hosts are unavailable', async () => {
  const names = (await createAgentToolHost().getDefinitions()).map(
    (definition) => definition.name,
  )

  expect(names).not.toContain('run_command')
  expect(names).not.toContain('get_diagnostics')
  expect(names).toEqual(
    expect.arrayContaining([
      'get_workspace_uri',
      'search_workspace',
      'read_file',
      'apply_patch',
    ]),
  )
})

test('exposes read tools but not write tools in a read-only workspace sandbox', async () => {
  const host = createAgentToolHost({
    fileSystemAccess: {
      allowRead: true,
      allowWrite: false,
      root: '.',
    },
  })
  const names = (await host.getDefinitions()).map(
    (definition) => definition.name,
  )

  expect(names).toEqual(
    expect.arrayContaining([
      'get_workspace_uri',
      'search_workspace',
      'read_file',
    ]),
  )
  expect(names).not.toContain('apply_patch')
  await expect(
    host.execute({
      arguments: JSON.stringify({
        newText: 'after',
        oldText: 'before',
        uri: 'file:///workspace/a.ts',
      }),
      callId: 'call-1',
      name: 'apply_patch',
    }),
  ).resolves.toEqual({
    content: 'Tool apply_patch is disabled by the file system sandbox',
    isError: true,
  })
})

test('write access implies workspace read access', async () => {
  const names = (
    await createAgentToolHost({
      fileSystemAccess: {
        allowRead: false,
        allowWrite: true,
        root: '.',
      },
    }).getDefinitions()
  ).map((definition) => definition.name)

  expect(names).toEqual(
    expect.arrayContaining([
      'get_workspace_uri',
      'search_workspace',
      'read_file',
      'apply_patch',
    ]),
  )
})

test('rejects unsupported sandbox roots', () => {
  expect(() =>
    createAgentToolHost({
      fileSystemAccess: {
        allowRead: true,
        allowWrite: false,
        root: '/tmp' as '.',
      },
    }),
  ).toThrow('Unsupported agent sandbox root: /tmp')
})

test('exposes the TypeScript execution tool and returns its result', async () => {
  const typeScriptExecutor = jest.fn(async (_code: string) => ({
    result: '3',
    success: true as const,
  }))
  const host = createAgentToolHost({ typeScriptExecutor })

  expect(host.getDefinitions()).toContainEqual(
    expect.objectContaining({ name: 'execute_typescript' }),
  )
  await expect(
    host.execute({
      arguments: JSON.stringify({ code: 'export const main = () => 1' }),
      callId: 'call-1',
      name: 'execute_typescript',
    }),
  ).resolves.toEqual({ content: '3', isError: false })
  expect(typeScriptExecutor).toHaveBeenCalledWith('export const main = () => 1')
})

test('returns TypeScript execution errors as tool errors', async () => {
  const host = createAgentToolHost({
    typeScriptExecutor: async () => ({
      error: 'main failed',
      success: false as const,
    }),
  })

  await expect(
    host.execute({
      arguments: JSON.stringify({ code: 'export const main = () => 1' }),
      callId: 'call-1',
      name: 'execute_typescript',
    }),
  ).resolves.toEqual({ content: 'main failed', isError: true })
})

const typeError = {
  columnIndex: 6,
  message: "Type 'string' is not assignable to type 'number'.",
  rowIndex: 2,
  source: 'ts',
  type: 'error',
  uri: 'file:///workspace/src/a.ts',
}

test('get_diagnostics returns formatted diagnostics from the diagnostics provider', async () => {
  const getDiagnostics = jest.fn<AgentDiagnosticsProvider['getDiagnostics']>(
    async () => [
      typeError,
      {
        columnIndex: 0,
        message: 'Unused variable',
        rowIndex: 0,
        type: 'warning',
        uri: 'file:///workspace/src/b.ts',
      },
    ],
  )
  const host = createAgentToolHost({
    diagnosticsProvider: { getDiagnostics },
    workspaceUriProvider: async () => 'file:///workspace',
  })

  await expect(
    host.execute({
      arguments: '{}',
      callId: 'call-1',
      name: 'get_diagnostics',
    }),
  ).resolves.toEqual({
    content:
      "src/a.ts:3:7 error Type 'string' is not assignable to type 'number'. (ts)\nsrc/b.ts:1:1 warning Unused variable",
    isError: false,
  })
  expect(getDiagnostics).toHaveBeenCalledWith()
})

test('get_diagnostics scopes diagnostics to a requested workspace uri', async () => {
  const getDiagnostics = jest.fn<AgentDiagnosticsProvider['getDiagnostics']>(
    async () => [typeError],
  )
  const host = createAgentToolHost({
    diagnosticsProvider: { getDiagnostics },
    workspaceUriProvider: async () => 'file:///workspace',
  })

  await expect(
    host.execute({
      arguments: JSON.stringify({ uri: 'file:///workspace/src/a.ts' }),
      callId: 'call-1',
      name: 'get_diagnostics',
    }),
  ).resolves.toEqual({
    content:
      "src/a.ts:3:7 error Type 'string' is not assignable to type 'number'. (ts)",
    isError: false,
  })
  expect(getDiagnostics).toHaveBeenCalledWith(['file:///workspace/src/a.ts'])

  getDiagnostics.mockResolvedValueOnce([])
  await expect(
    host.execute({
      arguments: JSON.stringify({ uri: 'file:///workspace/src/clean.ts' }),
      callId: 'call-2',
      name: 'get_diagnostics',
    }),
  ).resolves.toEqual({
    content: 'No diagnostics for src/clean.ts',
    isError: false,
  })
})

test.each(['file:///other/a.ts', 'file:///workspace/../outside.ts'])(
  'get_diagnostics rejects uri outside the workspace %s',
  async (uri) => {
    const getDiagnostics = jest.fn<AgentDiagnosticsProvider['getDiagnostics']>(
      async () => [],
    )
    const host = createAgentToolHost({
      diagnosticsProvider: { getDiagnostics },
      workspaceUriProvider: async () => 'file:///workspace',
    })

    const result = await host.execute({
      arguments: JSON.stringify({ uri }),
      callId: 'call-1',
      name: 'get_diagnostics',
    })

    expect(result.isError).toBe(true)
    expect(result.content).toContain('URI must stay inside the workspace')
    expect(getDiagnostics).not.toHaveBeenCalled()
  },
)

test('get_diagnostics limits long diagnostic lists', async () => {
  const diagnostics = Array.from({ length: 205 }, (_, rowIndex) => ({
    ...typeError,
    rowIndex,
  }))
  const host = createAgentToolHost({
    diagnosticsProvider: { getDiagnostics: async () => diagnostics },
    workspaceUriProvider: async () => 'file:///workspace',
  })

  const result = await host.execute({
    arguments: '{}',
    callId: 'call-1',
    name: 'get_diagnostics',
  })

  const lines = result.content.split('\n')
  expect(lines).toHaveLength(201)
  expect(lines.at(-1)).toBe(
    '5 more diagnostics were omitted. Pass a uri to check one file.',
  )
})

test('get_diagnostics describes the uri argument when a diagnostics provider is available', async () => {
  const withProvider = createAgentToolHost({
    diagnosticsProvider: { getDiagnostics: async () => [] },
  })
  const editorOnly = createAgentToolHost({
    editorContextProvider: { getContext: async () => ({}) },
  })

  const definition = (await withProvider.getDefinitions()).find(
    ({ name }) => name === 'get_diagnostics',
  )
  const legacyDefinition = (await editorOnly.getDefinitions()).find(
    ({ name }) => name === 'get_diagnostics',
  )

  expect(definition?.description).not.toContain('unavailable')
  expect(definition?.inputSchema).toEqual(
    expect.objectContaining({
      properties: { uri: { type: 'string' } },
    }),
  )
  expect(legacyDefinition?.inputSchema).toEqual(
    expect.objectContaining({ properties: {} }),
  )
})

test('get_diagnostics keeps a clear unavailable message without a diagnostics provider', async () => {
  await expect(
    createAgentToolHost().execute({
      arguments: '{}',
      callId: 'call-1',
      name: 'get_diagnostics',
    }),
  ).resolves.toEqual({
    content: 'Diagnostics are unavailable',
    isError: true,
  })

  const editorOnly = createAgentToolHost({
    editorContextProvider: {
      getContext: async () => ({ diagnostics: ['a.ts:1:1: broken'] }),
    },
    workspaceUriProvider: async () => 'file:///workspace',
  })
  await expect(
    editorOnly.execute({
      arguments: '{}',
      callId: 'call-2',
      name: 'get_diagnostics',
    }),
  ).resolves.toEqual({ content: 'a.ts:1:1: broken', isError: false })
  await expect(
    editorOnly.execute({
      arguments: JSON.stringify({ uri: 'file:///workspace/a.ts' }),
      callId: 'call-3',
      name: 'get_diagnostics',
    }),
  ).resolves.toEqual({
    content:
      'Diagnostics for a specific file are unavailable on this host. Call get_diagnostics without a uri to read the active editor diagnostics.',
    isError: true,
  })
})

test('get_diagnostics does not read workspace diagnostics without read access', async () => {
  const getDiagnostics = jest.fn<AgentDiagnosticsProvider['getDiagnostics']>(
    async () => [],
  )
  const host = createAgentToolHost({
    diagnosticsProvider: { getDiagnostics },
    fileSystemAccess: { allowRead: false, allowWrite: false, root: '.' },
  })

  const names = (await host.getDefinitions()).map(({ name }) => name)
  expect(names).not.toContain('get_diagnostics')
  await expect(
    host.execute({
      arguments: JSON.stringify({ uri: 'file:///workspace/a.ts' }),
      callId: 'call-1',
      name: 'get_diagnostics',
    }),
  ).resolves.toEqual(expect.objectContaining({ isError: true }))
  expect(getDiagnostics).not.toHaveBeenCalled()
})

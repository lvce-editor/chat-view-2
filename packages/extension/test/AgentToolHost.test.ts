/* eslint-disable unicorn/no-await-expression-member */
/* eslint-disable unicorn/max-nested-calls */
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

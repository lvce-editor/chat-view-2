/* eslint-disable @typescript-eslint/explicit-function-return-type, @typescript-eslint/prefer-readonly-parameter-types, regex/hoist-regex */
import type { AgentFileSystem } from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import { expect, test } from '@jest/globals'
import { createAgentToolHost } from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'

const workspace = 'memfs:///workspace/'

const createFileSystem = (
  files: Readonly<Record<string, string>>,
  symlinks: readonly string[] = [],
): AgentFileSystem & { readonly files: Map<string, string> } => {
  const contents = new Map(
    Object.entries(files).map(([path, content]) => [
      `${workspace}${path}`,
      content,
    ]),
  )
  return {
    exists: async (uri) => contents.has(uri),
    files: contents,
    readDirWithFileTypes: async (uri) => {
      const directory = uri.endsWith('/') ? uri : `${uri}/`
      const names = new Map<string, number>()
      for (const path of [...contents.keys(), ...symlinks]) {
        const fullPath = path.startsWith(workspace) ? path : workspace + path
        if (!fullPath.startsWith(directory)) {
          continue
        }
        const [name, ...rest] = fullPath.slice(directory.length).split('/')
        if (!name) {
          continue
        }
        let type = 7
        if (rest.length > 0) {
          type = 3
        } else if (symlinks.includes(path)) {
          type = 10
        }
        names.set(name, type)
      }
      if (names.size === 0) {
        throw new Error(`Directory not found: ${uri}`)
      }
      return Array.from(names, ([name, type]) => ({ name, type }))
    },
    readFile: async (uri) => {
      const content = contents.get(uri)
      if (content === undefined) {
        throw new Error(`File not found: ${uri}`)
      }
      return content
    },
    remove: async (uri) => {
      contents.delete(uri)
    },
    writeFile: async (uri, content) => {
      contents.set(uri, content)
    },
  }
}

const createHost = (fileSystem: AgentFileSystem) =>
  createAgentToolHost({
    fileSystem,
    workspaceUriProvider: async () => workspace,
  })

const readFile = async (
  host: ReturnType<typeof createHost>,
  path: string,
): Promise<string> => {
  const result = await host.execute({
    arguments: JSON.stringify({ uri: `${workspace}${path}` }),
    callId: `read-${path}`,
    name: 'read_file',
  })
  expect(result.isError).toBe(false)
  return result.content
}

test('includes the root AGENTS.md in the workspace context', async () => {
  const host = createHost(
    createFileSystem({
      'AGENTS.md': 'Use tabs for indentation.\n',
      'src/index.ts': 'export {}\n',
    }),
  )

  await expect(host.getWorkspaceContext()).resolves.toContain(
    'Repository instructions from AGENTS.md:\nUse tabs for indentation.\n',
  )
})

test('adds nested AGENTS.md instructions when reading a file in a subfolder', async () => {
  const host = createHost(
    createFileSystem({
      'AGENTS.md': 'Root rules\n',
      'packages/app/AGENTS.md': 'App rules\n',
      'packages/app/src/AGENTS.md': 'Source rules\n',
      'packages/app/src/index.ts': 'export const value = 1\n',
    }),
  )
  await host.beginTurn('task-1')

  const content = await readFile(host, 'packages/app/src/index.ts')

  expect(content).toContain('1: export const value = 1')
  expect(content).not.toContain('Root rules')
  const appIndex = content.indexOf(
    'Instructions from packages/app/AGENTS.md apply to files in packages/app/.',
  )
  const sourceIndex = content.indexOf(
    'Instructions from packages/app/src/AGENTS.md apply to files in packages/app/src/.',
  )
  expect(appIndex).toBeGreaterThan(content.indexOf('[hash '))
  expect(sourceIndex).toBeGreaterThan(appIndex)
  expect(content).toContain('App rules')
  expect(content).toContain('Source rules')
})

test('adds each nested AGENTS.md once per turn', async () => {
  const host = createHost(
    createFileSystem({
      'packages/app/a.ts': 'a\n',
      'packages/app/AGENTS.md': 'App rules\n',
      'packages/app/b.ts': 'b\n',
    }),
  )
  await host.beginTurn('task-1')

  expect(await readFile(host, 'packages/app/a.ts')).toContain('App rules')
  expect(await readFile(host, 'packages/app/b.ts')).not.toContain('App rules')
  expect(await readFile(host, 'packages/app/a.ts')).not.toContain('App rules')

  await host.beginTurn('task-1')

  expect(await readFile(host, 'packages/app/b.ts')).toContain('App rules')
})

test('does not repeat a nested AGENTS.md that the agent reads directly', async () => {
  const host = createHost(
    createFileSystem({
      'packages/app/a.ts': 'a\n',
      'packages/app/AGENTS.md': 'App rules\n',
    }),
  )
  await host.beginTurn('task-1')

  const direct = await readFile(host, 'packages/app/AGENTS.md')

  expect(direct).toContain('1: App rules')
  expect(direct).not.toContain('Instructions from')
  expect(await readFile(host, 'packages/app/a.ts')).not.toContain(
    'Instructions from',
  )
})

test('adds nested AGENTS.md instructions when editing or creating a file', async () => {
  const fileSystem = createFileSystem({
    'packages/app/AGENTS.md': 'App rules\n',
    'packages/app/existing.ts': 'old\n',
  })
  const host = createHost(fileSystem)
  await host.beginTurn('task-1')

  const result = await host.execute({
    arguments: JSON.stringify({
      newText: 'created\n',
      oldText: '',
      uri: `${workspace}packages/app/new/file.ts`,
    }),
    callId: 'call-1',
    name: 'apply_patch',
  })

  expect(result.isError).toBe(false)
  expect(result.content).toMatch(
    /^Updated packages\/app\/new\/file\.ts \[hash/u,
  )
  expect(result.content).toContain(
    'Instructions from packages/app/AGENTS.md apply to files in packages/app/.',
  )
  expect(fileSystem.files.get(`${workspace}packages/app/new/file.ts`)).toBe(
    'created\n',
  )
})

test('keeps tool results unchanged without nested AGENTS.md files', async () => {
  const host = createHost(
    createFileSystem({
      'AGENTS.md': 'Root rules\n',
      'node_modules/pkg/AGENTS.md': 'Dependency rules\n',
      'node_modules/pkg/index.js': 'module.exports = 1\n',
      'src/index.ts': 'export {}\n',
    }),
  )
  await host.beginTurn('task-1')

  expect(await readFile(host, 'src/index.ts')).toMatch(
    /^1: export \{\}\n2: \n\n\[hash [\da-f]{8}; lines 1-2 of 2\]$/u,
  )
  expect(await readFile(host, 'node_modules/pkg/index.js')).not.toContain(
    'Dependency rules',
  )
})

test('ignores nested AGENTS.md symbolic links', async () => {
  const host = createHost(
    createFileSystem({ 'packages/app/a.ts': 'a\n' }, [
      'packages/app/AGENTS.md',
    ]),
  )
  await host.beginTurn('task-1')

  expect(await readFile(host, 'packages/app/a.ts')).not.toContain(
    'Instructions from',
  )
})

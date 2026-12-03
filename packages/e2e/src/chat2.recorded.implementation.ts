import type { Test, TestApi } from '@lvce-editor/test-with-playwright'
import { runChatAction, waitForTasks } from './_ChatCommands.ts'

const workspace = 'memfs:///recorded-workspace/'

const replayUrl = 'http://127.0.0.1:8787'

const openChat = async (
  api: Pick<TestApi, 'Locator' | 'QuickPick' | 'expect'>,
): Promise<void> => {
  await api.QuickPick.open()
  await api.QuickPick.setValue('>toggle ai')
  await api.QuickPick.selectItem('View: Toggle AI-Native / IDE Layout')
  await api.expect(api.Locator('.Workbench.AiNativeLayout')).toHaveCount(1)
}

const prepareChat = async (
  api: Pick<TestApi, 'FileSystem' | 'Main' | 'Settings' | 'Workspace'>,
  files: Readonly<Record<string, string>> = {},
): Promise<void> => {
  await api.Main.closeAllEditors()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('lvce-chat-2')
    request.onsuccess = (): void => resolve()
    request.onerror = (): void =>
      reject(request.error || new Error('Unable to clear chat test state'))
    request.onblocked = (): void =>
      reject(new Error('Previous test retained the chat database'))
  })
  if (files) {
    try {
      await api.FileSystem.remove(workspace)
    } catch {
      /*
      The test workspace may not exist yet.
      */
    }
    await api.FileSystem.mkdir(workspace)
    for (const [path, content] of Object.entries(files)) {
      const parts = path.split('/')
      if (parts.length > 1) {
        await api.FileSystem.mkdir(
          `${workspace}${parts.slice(0, -1).join('/')}`,
        )
      }
      await api.FileSystem.writeFile(`${workspace}${path}`, content)
    }
    await api.Workspace.setPath(workspace)
  }
  await api.Settings.update({
    'chat2.backendUrl': replayUrl,
    'chat2.computerUseEnabled': false,
    'chat2.responseMethod': 'websocket',
    'chat2.selectedModelId': 'gpt-5.4-mini',
    'chat2.useMockBackend': false,
  })
}

const startMessage = async (
  api: Pick<TestApi, 'KeyBoard' | 'Locator' | 'expect'>,
  message: string,
  userIndex = 0,
): Promise<void> => {
  await api.Locator('textarea[name="composer"]').type(message)
  await api
    .expect(api.Locator('button[name="submit"]'))
    .toHaveAttribute('disabled', null)
  await api.KeyBoard.press('Enter')
  await api
    .expect(api.Locator('.ChatMessageUser').nth(userIndex))
    .toContainText(message)
}

export const name = 'chat2.recorded.implementation'

export const test: Test = async ({
  Command,
  expect,
  FileSystem,
  KeyBoard,
  Locator,
  Main,
  QuickPick,
  Settings,
  Workspace,
}) => {
  await prepareChat(
    {
      FileSystem,
      Main,
      Settings,
      Workspace,
    },
    {
      'package.json':
        JSON.stringify(
          {
            name: 'evaluation-fix-node-test',
            private: true,
            scripts: { test: 'node --test' },
            type: 'module',
            version: '1.0.0',
          },
          null,
          2,
        ) + '\n',
      'src/add.js': 'export const add = (left, right) => left - right\n',
      'test/add.test.js':
        "import assert from 'node:assert/strict'\nimport test from 'node:test'\nimport { add } from '../src/add.js'\n\ntest('adds two numbers', () => {\n  assert.equal(add(2, 3), 5)\n})\n",
    },
  )
  await openChat({
    expect,
    Locator,
    QuickPick,
  })
  await startMessage(
    { expect, KeyBoard, Locator },
    'Fix the obvious bug in this Node.js project so that npm test passes. Keep the change scoped to the bug.',
  )
  await waitForTasks({ expect, Locator })
  await runChatAction(Command, 'toggle-changes')
  const chatFileDiff = Locator('.ChatFileDiff')
  await expect(chatFileDiff).toContainText('--- a/src/add.js')
  const chatFileDiff2 = Locator('.ChatFileDiff')
  await expect(chatFileDiff2).toContainText('+++ b/src/add.js')
  const content = await FileSystem.readFile(`${workspace}src/add.js`)
  if (!content.includes('left + right')) {
    throw new Error(`The real file was not fixed: ${content}`)
  }
  const chatChanges = Locator('.ChatChanges')
  await expect(chatChanges).toContainText('src/add.js')
  const targetLocator = Locator('button[name="revert"]')
  await expect(targetLocator).toHaveCount(0)
}

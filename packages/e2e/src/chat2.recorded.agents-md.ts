import type { Test, TestApi } from '@lvce-editor/test-with-playwright'
import { waitForTasks } from './_ChatCommands.ts'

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
    'files.autoSave': 'off',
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

export const name = 'chat2.recorded.agents-md'

// Replay recordings are keyed by the complete normalized request. The first
// request matches only when it contains the root AGENTS.md, and the second only
// when the read_file result contains the nested packages/app/AGENTS.md.
export const test: Test = async ({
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
      'AGENTS.md': 'Root rule: mention the code word ROOT-ORCHID.\n',
      'packages/app/AGENTS.md':
        'Nested rule: mention the code word NESTED-MAPLE.\n',
      'packages/app/src/greeting.ts':
        "export const greeting = 'Hello from the app package'\n",
    },
  )
  await openChat({
    expect,
    Locator,
    QuickPick,
  })
  await startMessage(
    { expect, KeyBoard, Locator },
    'Read packages/app/src/greeting.ts and list the AGENTS.md code words that apply to it.',
  )
  await waitForTasks({ expect, Locator })
  const chatMessageAssistant = Locator('.ChatMessageAssistant')
  await expect(chatMessageAssistant).toContainText('ROOT-ORCHID')
  await expect(chatMessageAssistant).toContainText('NESTED-MAPLE')
}

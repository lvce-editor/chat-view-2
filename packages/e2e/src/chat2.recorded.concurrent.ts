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

const controlReplay = async (
  api: Pick<TestApi, 'Command' | 'Settings'>,
  action: 'pause' | 'resume',
): Promise<void> => {
  // The test worker has no external fetch capability. Use a catalog-only
  // session to control the local replay server without generating a response.
  await api.Settings.update({
    'chat2.backendUrl': `${replayUrl}/__replay/${action}`,
    'chat2.computerUseEnabled': false,
  })
  try {
    await api.Command.executeExtensionCommand(
      'chat2.createSession',
      'gpt-5.4-mini',
    )
  } finally {
    await api.Settings.update({
      'chat2.backendUrl': replayUrl,
      'chat2.computerUseEnabled': false,
    })
  }
}

const startMessage = async (
  api: Pick<TestApi, 'KeyBoard' | 'Locator' | 'expect'>,
  message: string,
): Promise<void> => {
  await api.Locator('textarea[name="composer"]').type(message)
  await api
    .expect(api.Locator('button[name="submit"]'))
    .toHaveAttribute('disabled', null)
  await api.KeyBoard.press('Enter')
  await api
    .expect(api.Locator('.ChatMessageUser').nth(0))
    .toContainText(message)
}

export const name = 'chat2.recorded.concurrent'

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
      'a.txt': 'first original\n',
      'b.txt': 'second original\n',
    },
  )
  await openChat({
    expect,
    Locator,
    QuickPick,
  })
  await controlReplay({ Command, Settings }, 'pause')
  try {
    await startMessage(
      { expect, KeyBoard, Locator },
      'Replace first original in a.txt with first updated. Keep the change scoped to that file. Preserve all other content and the existing single trailing newline.',
    )
    const chatTaskStatusRunning = Locator('.ChatTaskStatus-running')
    await expect(chatTaskStatusRunning).toHaveCount(1)
    await runChatAction(Command, 'new-task')
    const chatMessageUser = Locator('.ChatMessageUser')
    await expect(chatMessageUser).toHaveCount(0)
    const chatMessageAssistant = Locator('.ChatMessageAssistant')
    await expect(chatMessageAssistant).toHaveCount(0)
    const targetLocator = Locator('textarea[name="composer"]')
    await expect(targetLocator).toHaveValue('')
    await startMessage(
      { expect, KeyBoard, Locator },
      'Replace second original in b.txt with second updated. Keep the change scoped to that file. Preserve all other content and the existing single trailing newline.',
    )
    const chatTaskStatusRunning2 = Locator('.ChatTaskStatus-running')
    await expect(chatTaskStatusRunning2).toHaveCount(2)
  } finally {
    await controlReplay({ Command, Settings }, 'resume')
  }
  await waitForTasks({ expect, Locator }, 2)
  await FileSystem.shouldHaveFile(`${workspace}a.txt`, 'first updated\n')
  await FileSystem.shouldHaveFile(`${workspace}b.txt`, 'second updated\n')
}

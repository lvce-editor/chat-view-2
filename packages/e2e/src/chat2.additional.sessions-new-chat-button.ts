import type { Test, TestApi } from '@lvce-editor/test-with-playwright'
import { openChatTask, runChatAction } from './_ChatCommands.ts'

const prepareChat = async (
  api: Pick<TestApi, 'Command' | 'Main' | 'Settings'>,
): Promise<void> => {
  await api.Main.closeAllEditors()
  await api.Settings.update({
    'chat2.selectedModelId': 'gpt-5.4',
    'chat2.useMockBackend': true,
  })
  await api.Command.execute('SideBar.show', 'chat2.views.chat', true)
}

export const name = 'chat2.additional.sessions-new-chat-button'

export const test: Test = async ({
  Command,
  expect,
  Locator,
  Main,
  Settings,
}) => {
  await prepareChat({
    Command,
    Main,
    Settings,
  })
  await Command.executeExtensionCommand('chat2.toggleAiNativeLayout')
  await openChatTask(Command, Locator('.ChatTaskButton').nth(0))
  const chatDetailView = Locator('.ChatDetailView')
  await expect(chatDetailView).toBeVisible()
  await runChatAction(Command, 'new-task')
  const chatDetailTitle = Locator('.ChatDetailTitle')
  await expect(chatDetailTitle).toHaveCount(0)
  const targetLocator = Locator('textarea[name="composer"]')
  await expect(targetLocator).toHaveValue('')
}

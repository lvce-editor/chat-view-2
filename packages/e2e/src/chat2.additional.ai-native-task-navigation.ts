import type { Test, TestApi } from '@lvce-editor/test-with-playwright'
import { openChatTask } from './_ChatCommands.ts'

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

export const name = 'chat2.additional.ai-native-task-navigation'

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
  await openChatTask(Command, Locator('.ChatSessions .ChatTaskButton').nth(0))
  const chatDetailView = Locator('.ChatDetailView')
  await expect(chatDetailView).toBeVisible()
  const chatDetailTitle = Locator('.ChatDetailTitle')
  await expect(chatDetailTitle).toHaveText('Add worker memory usage')
  const chatMessageUser = Locator('.ChatMessageUser')
  await expect(chatMessageUser).toContainText('Add worker memory usage')
}

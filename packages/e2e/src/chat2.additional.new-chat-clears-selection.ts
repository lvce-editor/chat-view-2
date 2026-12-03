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

const openTask = async (
  api: Pick<TestApi, 'Command' | 'Locator' | 'expect'>,
  index: number,
): Promise<void> => {
  await openChatTask(api.Command, api.Locator('.ChatTaskButton').nth(index))
  await api.expect(api.Locator('.ChatDetailView')).toBeVisible()
}

export const name = 'chat2.additional.new-chat-clears-selection'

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
  await openTask({ Command, expect, Locator }, 0)
  await Command.executeExtensionCommand('chat2.newChat')
  const chatDetailTitle = Locator('.ChatDetailTitle')
  await expect(chatDetailTitle).toHaveCount(0)
  const chatListView = Locator('.ChatListView')
  await expect(chatListView).toBeVisible()
  const targetLocator = Locator('textarea[name="composer"]')
  await expect(targetLocator).toHaveValue('')
}

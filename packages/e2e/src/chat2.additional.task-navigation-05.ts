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

export const name = 'chat2.additional.task-navigation-05'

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
  await openTask({ Command, expect, Locator }, 4)
  const chatDetailTitle = Locator('.ChatDetailTitle')
  await expect(chatDetailTitle).toHaveText('Dispose web contents view on close')
  const chatMessageUser = Locator('.ChatMessageUser')
  await expect(chatMessageUser).toContainText(
    'Dispose web contents view on close',
  )
  const chatMessageAssistant = Locator('.ChatMessageAssistant')
  await expect(chatMessageAssistant).toContainText(
    'I inspected the relevant files',
  )
}

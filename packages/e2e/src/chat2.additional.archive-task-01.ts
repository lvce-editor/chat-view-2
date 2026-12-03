import type { Test, TestApi } from '@lvce-editor/test-with-playwright'
import { runChatAction } from './_ChatCommands.ts'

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

export const name = 'chat2.additional.archive-task-01'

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
  const task = Locator('.ChatTaskButton').nth(0)
  await expect(task).toHaveText('Add worker memory usage')
  await runChatAction(Command, Locator('.ChatTaskArchiveButton').nth(0))
  const chatTaskButton = Locator('.ChatTaskButton')
  await expect(chatTaskButton).toHaveCount(19)
  const chatTaskButton2 = Locator('.ChatTaskButton').nth(0)
  await expect(chatTaskButton2).toHaveText('Fix quickpick beforeinput crash')
}

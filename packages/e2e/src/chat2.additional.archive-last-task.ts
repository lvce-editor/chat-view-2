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

export const name = 'chat2.additional.archive-last-task'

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
  const tasks = Locator('.ChatTaskButton')
  const selectedTask = tasks.nth(19)
  await expect(selectedTask).toHaveText('Triage open PRs')
  await runChatAction(Command, Locator('.ChatTaskArchiveButton').nth(19))
  await expect(tasks).toHaveCount(19)
  const selectedTask2 = tasks.nth(18)
  await expect(selectedTask2).toHaveText('Enable TypeScript diagnostics e2e')
}

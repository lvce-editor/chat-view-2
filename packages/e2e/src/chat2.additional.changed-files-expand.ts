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

export const name = 'chat2.additional.changed-files-expand'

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
  await Locator('textarea[name="composer"]').type('Make a scoped change')
  await runChatAction(Command, 'submit')
  const changes = Locator('.ChatChanges')
  await expect(changes).toContainText('Edited 5 files')
  const toggle = Locator('button[name="toggle-changes"]').nth(0)
  await runChatAction(Command, 'toggle-changes')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const chatChangedFile = Locator('.ChatChangedFile')
  await expect(chatChangedFile).toHaveCount(5)
}

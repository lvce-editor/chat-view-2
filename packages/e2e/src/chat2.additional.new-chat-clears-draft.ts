import type { Test, TestApi } from '@lvce-editor/test-with-playwright'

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

export const name = 'chat2.additional.new-chat-clears-draft'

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
  await Locator('textarea[name="composer"]').type(
    'Discard this unfinished draft',
  )
  await Command.executeExtensionCommand('chat2.newChat')
  const targetLocator = Locator('textarea[name="composer"]')
  await expect(targetLocator).toHaveValue('')
  const chatMessageUser = Locator('.ChatMessageUser')
  await expect(chatMessageUser).toHaveCount(0)
}

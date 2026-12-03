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

export const name = 'chat2.additional.composer-whitespace-disabled'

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
  const submit = Locator('button[name="submit"]')
  await Locator('textarea[name="composer"]').type(' '.repeat(3))
  await expect(submit).toHaveJSProperty('disabled', true)
  const chatMessageUser = Locator('.ChatMessageUser')
  await expect(chatMessageUser).toHaveCount(0)
}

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

export const name = 'chat2.additional.status-command-empty-session'

export const test: Test = async ({
  Command,
  expect,
  KeyBoard,
  Locator,
  Main,
  Settings,
}) => {
  await prepareChat({
    Command,
    Main,
    Settings,
  })
  await Command.executeExtensionCommand('chat2.newChat')
  const composer = Locator('textarea[name="composer"]')
  await composer.type('/status')
  await composer.dispatchEvent('focus', { bubbles: true } as unknown as string)
  await expect(composer).toBeFocused()
  const targetLocator = Locator('button[name="submit"]')
  await expect(targetLocator).toHaveAttribute('disabled', null)
  await KeyBoard.press('Enter')
  const chatStatusPopup = Locator('.ChatStatusPopup')
  await expect(chatStatusPopup).toBeVisible()
  const chatStatusPopup2 = Locator('.ChatStatusPopup')
  await expect(chatStatusPopup2).toContainText('No session yet')
  const chatMessageUser = Locator('.ChatMessageUser')
  await expect(chatMessageUser).toHaveCount(0)
}

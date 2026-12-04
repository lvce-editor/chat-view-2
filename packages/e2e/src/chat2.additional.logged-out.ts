import type { Test } from '@lvce-editor/test-with-playwright'

export const name = 'chat2.additional.logged-out'

export const test: Test = async ({
  Command,
  expect,
  Locator,
  Main,
  Settings,
}) => {
  await Main.closeAllEditors()
  await Settings.update({
    'chat2.backendUrl': '',
    'chat2.useMockBackend': false,
  })
  await Command.execute('SideBar.show', 'chat2.views.chat', true)
  const chatLoginTitle = Locator('.ChatLoginTitle')
  await expect(chatLoginTitle).toHaveText('Log in to Chat 2')
  const chatLoginContent = Locator('.ChatLoginContent')
  await expect(chatLoginContent).toBeVisible()
  const targetLocator = Locator('button[name="login"]')
  await expect(targetLocator).toHaveText('Log in')
  const targetLocator2 = Locator('textarea[name="composer"]')
  await expect(targetLocator2).toHaveCount(0)
  await Command.executeExtensionCommand('chat2.toggleAiNativeLayout')
  const aiNativeLayout = Locator('.Workbench.AiNativeLayout')
  await expect(aiNativeLayout).toBeVisible()
  const chatFocusMode = Locator('.ChatLoggedOut.ChatFocusMode')
  await expect(chatFocusMode).toBeVisible()
  const chatLoginContent2 = Locator('.ChatLoginContent')
  await expect(chatLoginContent2).toBeVisible()
  const targetLocator3 = Locator('button[name="login"]')
  await expect(targetLocator3).toBeVisible()
  const chatSessions = Locator('.ChatSessions')
  await expect(chatSessions).toHaveCount(0)
}

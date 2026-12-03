import type { Test } from '@lvce-editor/test-with-playwright'

export const name = 'chat2.virtual-dom-view.task-list'

export const test: Test = async ({
  Command,
  expect,
  Locator,
  Main,
  Settings,
}) => {
  await Main.closeAllEditors()
  await Settings.update({ 'chat2.useMockBackend': true })
  await Command.executeExtensionCommand('chat2.show')

  const tasks = Locator('.ChatTaskButton')
  const composerContainer = Locator('.ChatComposer')
  const composer = Locator('textarea[name="composer"]')
  const submit = Locator('button[name="submit"]')
  await expect(tasks).toHaveCount(20)
  const firstTask = tasks.nth(0)
  await expect(firstTask).toHaveCSS('cursor', 'pointer')
  await expect(composerContainer).toHaveCSS('margin', '8px 16px 24px')
  await expect(composer).toBeVisible()
  await expect(submit).toBeVisible()
}

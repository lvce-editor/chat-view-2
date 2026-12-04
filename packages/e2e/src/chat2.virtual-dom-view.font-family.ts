import type { Test } from '@lvce-editor/test-with-playwright'

export const name = 'chat2.virtual-dom-view.font-family'

export const test: Test = async ({
  Command,
  expect,
  Locator,
  Main,
  Settings,
}) => {
  await Main.closeAllEditors()
  await Settings.update({
    'chat2.fontFamily': 'monospace',
    'chat2.useMockBackend': true,
  })
  await Command.executeExtensionCommand('chat2.show')

  const task = Locator('.ChatTaskButton').nth(0)
  await expect(task).toHaveCSS('font-family', 'monospace')
}

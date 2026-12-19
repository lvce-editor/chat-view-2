import type { Test } from '@lvce-editor/test-with-playwright'
import { openChatTask, runChatAction } from './_ChatCommands.ts'

export const name = 'chat2.virtual-dom-view.session-open-elsewhere'

interface OtherWindow {
  readonly close: () => void
  readonly stolen: Promise<boolean>
}

// The test worker shares the editor's origin, so holding the session's Web
// Lock here looks to the chat view like the session is open in another window.
const openSessionInAnotherWindow = async (): Promise<OtherWindow> => {
  const granted = Promise.withResolvers<void>()
  const close = Promise.withResolvers<void>()
  const stolen = Promise.withResolvers<boolean>()
  const hold = async (): Promise<void> => {
    try {
      await navigator.locks.request('lvce-chat-2-session:mock-task-1', { steal: true }, async () => {
        granted.resolve()
        await close.promise
      })
      stolen.resolve(false)
    } catch {
      granted.resolve()
      stolen.resolve(true)
    }
  }
  void hold()
  await granted.promise
  return { close: close.resolve, stolen: stolen.promise }
}

export const test: Test = async ({ Command, expect, Locator, Main, Settings }) => {
  await Main.closeAllEditors()
  await Settings.update({
    'chat2.selectedModelId': 'gpt-5.4',
    'chat2.useMockBackend': true,
  })
  await Command.execute('SideBar.show', 'chat2.views.chat', true)
  const notice = Locator('.ChatSessionOpenElsewhere')
  const composer = Locator('.ChatComposer')
  const title = Locator('.ChatDetailTitle')
  const openHereButton = Locator('.ChatSessionOpenElsewhereButton')

  const otherWindow = await openSessionInAnotherWindow()
  try {
    await openChatTask(Command, Locator('.ChatTaskButton').nth(0))
    await expect(title).toHaveText('Add worker memory usage')
    await expect(notice).toBeVisible()
    await expect(notice).toContainText('This session is still open somewhere else.')
    await expect(openHereButton).toHaveText('Open here anyway')
    await expect(composer).toHaveCount(0)

    await runChatAction(Command, 'open-session-here')
    await expect(notice).toHaveCount(0)
    await expect(composer).toBeVisible()
    if (!(await otherWindow.stolen)) {
      throw new Error('Expected Open here anyway to take the session from the other window')
    }
  } finally {
    otherWindow.close()
  }

  // Another window can take the session back, which blocks this window again.
  const thirdWindow = await openSessionInAnotherWindow()
  try {
    await expect(notice).toBeVisible()
    await expect(composer).toHaveCount(0)
  } finally {
    thirdWindow.close()
  }

  // Leave the session usable for later tests in the same page.
  await runChatAction(Command, 'open-session-here')
  await expect(notice).toHaveCount(0)
  await expect(composer).toBeVisible()
}

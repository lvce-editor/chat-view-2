import type { Test, TestApi } from '@lvce-editor/test-with-playwright'
import { runChatAction } from './_ChatCommands.ts'

export const name = 'chat2.virtual-dom-view.message-selection-copy'

const FocusEditorText = 12

const editorLinePattern = /editor line/

// The memory clipboard assertion reads once while keybindings run async, so
// poll through renderer worker round trips instead of sleeping.
const maxClipboardChecks = 100

const waitForClipboardText = async (
  ClipBoard: TestApi['ClipBoard'],
  expected: RegExp,
): Promise<void> => {
  for (let attempt = 1; ; attempt++) {
    try {
      await ClipBoard.shouldHaveText(expected)
      return
    } catch (error) {
      if (attempt >= maxClipboardChecks) {
        throw error
      }
    }
  }
}

// An editor copy wrongly triggered by Ctrl+C lands within the same number of
// round trips that the positive editor copy above needs.
const expectClipboardToKeepText = async (
  ClipBoard: TestApi['ClipBoard'],
  expected: string,
): Promise<void> => {
  for (let attempt = 0; attempt < maxClipboardChecks; attempt++) {
    await ClipBoard.shouldHaveText(expected)
  }
}

// Selecting part of a chat message must leave Ctrl+C to the browser. A
// previously focused editor must not keep its copy keybinding.
export const test: Test = async ({
  ClipBoard,
  Command,
  Editor,
  expect,
  FileSystem,
  KeyBoard,
  Locator,
  Main,
  Settings,
}) => {
  await Main.closeAllEditors()
  await ClipBoard.enableMemoryClipBoard()
  await Settings.update({ 'chat2.useMockBackend': true })
  await Command.executeExtensionCommand('chat2.show')
  await Locator('textarea[name="composer"]').type('alpha beta gamma delta')
  await runChatAction(Command, 'submit')
  const messages = Locator('.ChatMessages')
  const userMessage = Locator('.ChatMessageUser .ChatMessageText')
  await expect(userMessage).toContainText('alpha beta gamma delta')
  await expect(messages).toHaveAttribute('tabindex', '-1')

  const tmpDir = await FileSystem.getTmpDir()
  await FileSystem.writeFile(`${tmpDir}/notes.txt`, 'editor line')
  await Main.openUri(`${tmpDir}/notes.txt`)
  // Mouse focus in a text editor activates its Ctrl+C keybinding.
  await Command.execute('Focus.setFocus', FocusEditorText)
  await Editor.selectAll()
  await ClipBoard.writeText('before editor copy')
  await KeyBoard.press('Control+C')
  await waitForClipboardText(ClipBoard, editorLinePattern)

  await ClipBoard.writeText('native selection copy')
  // Pointer selection focuses the messages container, as a real mousedown does.
  const components: readonly {
    readonly moduleId: string
    readonly uid: number
  }[] = await Command.execute('ComponentState.getComponents')
  const chat = components.find((item) => item.moduleId === 'ExtensionView')
  if (!chat) {
    throw new Error('Expected Chat 2 to be open')
  }
  await Command.execute('Viewlet.focusSelector', chat.uid, '.ChatMessages')
  await expect(messages).toBeFocused()
  await KeyBoard.press('Control+C')
  await expectClipboardToKeepText(ClipBoard, 'native selection copy')
}

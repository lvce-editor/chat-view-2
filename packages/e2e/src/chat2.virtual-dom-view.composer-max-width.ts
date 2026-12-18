import type { Test } from '@lvce-editor/test-with-playwright'

export const name = 'chat2.virtual-dom-view.composer-max-width'

export const test: Test = async ({ Command, expect, Locator, Settings }) => {
  await Settings.update({
    'chat2.experimentalFocusMode': true,
    'chat2.useMockBackend': true,
  })
  await Command.executeExtensionCommand('chat2.show')

  // IDE layout: the composer area is capped at the 680px composer column plus
  // its 16px gutters, and centered, so wide panes do not stretch the composer.
  const composerArea = Locator('.ChatComposerArea')
  const composer = Locator('.ChatComposer')
  await expect(composerArea).toHaveCSS('max-width', '712px')
  await expect(composerArea).toHaveCSS('box-sizing', 'border-box')
  await expect(composer).toHaveCSS('margin-left', '16px')
  await expect(composer).toHaveCSS('margin-right', '16px')

  // Focus mode keeps its own 780px centered column and is not capped by the IDE rule.
  await Command.executeExtensionCommand('chat2.toggleFocusMode')
  const composerAreaAiNative = Locator('.ChatComposerAreaAiNative')
  await expect(composerAreaAiNative).toHaveCSS('max-width', 'none')
}

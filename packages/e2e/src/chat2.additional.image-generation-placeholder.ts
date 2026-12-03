import type { Test } from '@lvce-editor/test-with-playwright'

export const name = 'chat2.additional.image-generation-placeholder'

export const test: Test = async ({
  Command,
  ComponentState,
  expect,
  Locator,
  Main,
  Settings,
}) => {
  await Main.closeAllEditors()
  await Settings.update({
    'chat2.useMockBackend': true,
  })
  await Command.execute('SideBar.show', 'chat2.views.chat', true)
  const components = await ComponentState.getComponents()
  const view = components.find(
    (component) => component.moduleId === 'ExtensionView',
  )
  if (!view) throw new Error('Chat 2 view is not mounted')
  const state = await ComponentState.getState<{
    readonly selectedTask?: Readonly<Record<string, unknown>>
  }>(view.uid)
  const timestamp = new Date().toISOString()
  const runningTask = {
    createdAt: timestamp,
    events: [],
    id: 'image-generation-placeholder',
    imageGenerationActive: true,
    modelId: 'gpt-test',
    status: 'running',
    title: 'Image generation',
    updatedAt: timestamp,
  }
  await ComponentState.setState(view.uid, {
    ...state,
    selectedTask: runningTask,
  })

  const placeholder = Locator('.ChatImageGenerationPlaceholder')
  await expect(placeholder).toBeVisible()
  await expect(placeholder).toHaveAttribute('role', 'status')
  await expect(placeholder).toHaveAttribute('aria-label', 'Generating image')

  await ComponentState.setState(view.uid, {
    ...state,
    selectedTask: { ...runningTask, status: 'interrupted' },
  })
  await expect(placeholder).toHaveCount(0)

  await ComponentState.setState(view.uid, {
    ...state,
    selectedTask: undefined,
  })
  await expect(placeholder).toHaveCount(0)
}

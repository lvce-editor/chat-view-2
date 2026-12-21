/* eslint-disable @typescript-eslint/explicit-function-return-type, @typescript-eslint/prefer-readonly-parameter-types */
import { expect, jest, test } from '@jest/globals'
import { createSessionLocks, sessionLockName, type SessionLockManager } from '../src/parts/SessionLock/SessionLock.ts'

// Simulates the Web Locks semantics the session lock relies on: a held lock
// denies ifAvailable requests, and steal rejects the previous holder's request.
const createLockManager = (): SessionLockManager & { readonly held: Set<string> } => {
  const holders = new Map<string, (error: Error) => void>()
  return {
    get held() {
      return new Set(holders.keys())
    },
    async request(name, options, callback) {
      const previous = holders.get(name)
      if (previous) {
        if (!options.steal) {
          return callback(null)
        }
        holders.delete(name)
        previous(new DOMException('The lock was stolen', 'AbortError'))
      }
      const stolen = Promise.withResolvers<never>()
      holders.set(name, stolen.reject)
      try {
        return await Promise.race([callback({ mode: 'exclusive', name }), stolen.promise])
      } finally {
        if (holders.get(name) === stolen.reject) {
          holders.delete(name)
        }
      }
    },
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve()
  }
}

test('a session open in one window is reported as open elsewhere in another window', async () => {
  const lockManager = createLockManager()
  const firstWindow = createSessionLocks(() => lockManager)
  const secondWindow = createSessionLocks(() => lockManager)
  const onLost = jest.fn()

  await expect(firstWindow.acquire('task-1', {}, onLost)).resolves.toBe(true)
  await expect(secondWindow.acquire('task-1', {}, jest.fn())).resolves.toBe(false)
  await expect(secondWindow.acquire('task-2', {}, jest.fn())).resolves.toBe(true)
  expect(onLost).not.toHaveBeenCalled()
  expect(lockManager.held).toStrictEqual(new Set([sessionLockName('task-1'), sessionLockName('task-2')]))
})

test('views in the same window share a session without warning each other', async () => {
  const lockManager = createLockManager()
  const window = createSessionLocks(() => lockManager)
  const first = {}
  const second = {}

  const results = await Promise.all([window.acquire('task-1', first, jest.fn()), window.acquire('task-1', second, jest.fn())])
  expect(results).toStrictEqual([true, true])

  window.release('task-1', first)
  await flush()
  expect(lockManager.held).toStrictEqual(new Set([sessionLockName('task-1')]))

  window.release('task-1', second)
  await flush()
  expect(lockManager.held).toStrictEqual(new Set())
})

test('closing a session in one window lets another window open it', async () => {
  const lockManager = createLockManager()
  const firstWindow = createSessionLocks(() => lockManager)
  const secondWindow = createSessionLocks(() => lockManager)
  const owner = {}

  await firstWindow.acquire('task-1', owner, jest.fn())
  firstWindow.release('task-1', owner)
  await flush()

  await expect(secondWindow.acquire('task-1', {}, jest.fn())).resolves.toBe(true)
})

test('reopening a session right after closing it keeps the lock in the same window', async () => {
  const lockManager = createLockManager()
  const window = createSessionLocks(() => lockManager)
  const otherWindow = createSessionLocks(() => lockManager)
  const owner = {}

  const first = window.acquire('task-1', owner, jest.fn())
  window.release('task-1', owner)
  const reopened = window.acquire('task-1', owner, jest.fn())

  await expect(first).resolves.toBe(true)
  await expect(reopened).resolves.toBe(true)
  await flush()
  await expect(otherWindow.acquire('task-1', {}, jest.fn())).resolves.toBe(false)
})

test('opening a session here anyway takes it from the other window and notifies its views', async () => {
  const lockManager = createLockManager()
  const firstWindow = createSessionLocks(() => lockManager)
  const secondWindow = createSessionLocks(() => lockManager)
  const firstLost = jest.fn()
  const secondViewLost = jest.fn()
  const otherTaskLost = jest.fn()
  await firstWindow.acquire('task-1', {}, firstLost)
  await firstWindow.acquire('task-1', {}, secondViewLost)
  await firstWindow.acquire('task-2', {}, otherTaskLost)
  const taker = {}
  const takerLost = jest.fn()

  await expect(secondWindow.acquire('task-1', taker, takerLost)).resolves.toBe(false)
  await secondWindow.takeOver('task-1', taker, takerLost)
  await flush()

  expect(firstLost).toHaveBeenCalledTimes(1)
  expect(secondViewLost).toHaveBeenCalledTimes(1)
  expect(otherTaskLost).not.toHaveBeenCalled()
  expect(takerLost).not.toHaveBeenCalled()
  await expect(firstWindow.acquire('task-1', {}, jest.fn())).resolves.toBe(false)

  // The first window can take the session back.
  const reclaimer = {}
  await firstWindow.takeOver('task-1', reclaimer, jest.fn())
  await flush()
  expect(takerLost).toHaveBeenCalledTimes(1)
})

test('taking over a session this window already holds keeps the existing lock', async () => {
  const request = jest.fn(createLockManager().request)
  const window = createSessionLocks(() => ({ request }))
  await window.acquire('task-1', {}, jest.fn())

  await window.takeOver('task-1', {}, jest.fn())

  expect(request).toHaveBeenCalledTimes(1)
})

test('sessions stay usable when the runtime has no Web Locks', async () => {
  const sessionLocks = createSessionLocks(() => undefined)

  await expect(sessionLocks.acquire('task-1', {}, jest.fn())).resolves.toBe(true)
  await expect(sessionLocks.takeOver('task-1', {}, jest.fn())).resolves.toBeUndefined()
  expect(() => sessionLocks.release('task-1', {})).not.toThrow()
})

test('a failing lock request does not block the session', async () => {
  const sessionLocks = createSessionLocks(() => ({
    async request() {
      throw new Error('Locks are unavailable')
    },
  }))

  await expect(sessionLocks.acquire('task-1', {}, jest.fn())).resolves.toBe(true)
})

test('runtime Web Locks report a session held by another window', async () => {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- older Node versions have no navigator.locks
  if (typeof navigator === 'undefined' || !navigator.locks) {
    return
  }
  const firstWindow = createSessionLocks(() => navigator.locks)
  const secondWindow = createSessionLocks(() => navigator.locks)
  const firstOwner = {}
  const firstLost = jest.fn()
  const id = `runtime-${crypto.randomUUID()}`

  await expect(firstWindow.acquire(id, firstOwner, firstLost)).resolves.toBe(true)
  await expect(secondWindow.acquire(id, {}, jest.fn())).resolves.toBe(false)

  const taker = {}
  await secondWindow.takeOver(id, taker, jest.fn())
  await flush()
  expect(firstLost).toHaveBeenCalledTimes(1)

  secondWindow.release(id, taker)
  await flush()
  const locks = await navigator.locks.query()
  expect(locks.held?.some((lock) => lock.name === sessionLockName(id))).toBe(false)
})

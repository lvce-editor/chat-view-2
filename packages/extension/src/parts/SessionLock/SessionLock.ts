/* eslint-disable @typescript-eslint/prefer-readonly-parameter-types */
// A Web Lock per open chat session lets another window tell that a session is
// already open. Browsers release a lock when its window or worker closes or
// crashes, so a stale owner cannot keep a session blocked.
export const sessionLockName = (id: string): string => `lvce-chat-2-session:${id}`

interface SessionLockOptions {
  readonly ifAvailable?: boolean
  readonly steal?: boolean
}

export interface SessionLockManager {
  readonly request: (name: string, options: SessionLockOptions, callback: (lock: Lock | null) => Promise<void> | void) => Promise<unknown>
}

export interface SessionLocks {
  // Resolves to false when another window holds the session. Instances in the
  // same worker share one lock, so they do not count as another window.
  readonly acquire: (id: string, owner: object, onLost: () => void) => Promise<boolean>
  readonly release: (id: string, owner: object) => void
  // Takes the session from another window. That window's owners are notified
  // through their onLost callbacks.
  readonly takeOver: (id: string, owner: object, onLost: () => void) => Promise<void>
}

interface Entry {
  readonly owners: Map<object, () => void>
  ready: Promise<boolean>
  release: () => void
}

const getDefaultLockManager = (): SessionLockManager | undefined => {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- navigator.locks is missing in insecure contexts and in some runtimes
  if (typeof navigator === 'undefined' || !navigator.locks) {
    return undefined
  }
  return navigator.locks
}

export const createSessionLocks = (getLockManager: () => SessionLockManager | undefined = getDefaultLockManager): SessionLocks => {
  const entries = new Map<string, Entry>()

  const request = (id: string, entry: Entry, options: SessionLockOptions, lockManager: SessionLockManager): Promise<boolean> => {
    const granted = Promise.withResolvers<boolean>()
    const hold = Promise.withResolvers<void>()
    let held = false
    entry.release = (): void => hold.resolve()
    const run = async (): Promise<void> => {
      try {
        await lockManager.request(sessionLockName(id), options, (lock) => {
          if (!lock) {
            if (entries.get(id) === entry) {
              entries.delete(id)
            }
            granted.resolve(false)
            return undefined
          }
          held = true
          granted.resolve(true)
          return hold.promise
        })
      } catch {
        if (entries.get(id) === entry) {
          entries.delete(id)
        }
        if (!held) {
          // Without a working lock there is nothing to compare against, so
          // fail open rather than blocking the session.
          granted.resolve(true)
          return
        }
        // Another window stole the lock.
        for (const onLost of entry.owners.values()) {
          onLost()
        }
        entry.owners.clear()
      }
    }
    void run()
    return granted.promise
  }

  const createEntry = (id: string, options: SessionLockOptions, lockManager: SessionLockManager): Entry => {
    const entry: Entry = {
      owners: new Map(),
      ready: Promise.resolve(false),
      release: () => {},
    }
    entries.set(id, entry)
    entry.ready = request(id, entry, options, lockManager)
    return entry
  }

  const releaseIfUnused = (id: string, entry: Entry): void => {
    if (entries.get(id) !== entry || entry.owners.size > 0) {
      return
    }
    entries.delete(id)
    entry.release()
  }

  return {
    async acquire(id, owner, onLost): Promise<boolean> {
      const lockManager = getLockManager()
      if (!lockManager) {
        return true
      }
      const entry = entries.get(id) ?? createEntry(id, { ifAvailable: true }, lockManager)
      entry.owners.set(owner, onLost)
      const held = await entry.ready
      if (!held) {
        entry.owners.delete(owner)
      }
      return held
    },
    release(id, owner): void {
      const entry = entries.get(id)
      if (!entry?.owners.delete(owner) || entry.owners.size > 0) {
        return
      }
      // Wait for a pending request, so reopening the session at once reuses
      // this lock instead of racing it.
      void entry.ready.finally(() => releaseIfUnused(id, entry))
    },
    async takeOver(id, owner, onLost): Promise<void> {
      const lockManager = getLockManager()
      if (!lockManager) {
        return
      }
      const existing = entries.get(id)
      if (existing && (await existing.ready) && entries.get(id) === existing) {
        existing.owners.set(owner, onLost)
        return
      }
      const entry = createEntry(id, { steal: true }, lockManager)
      entry.owners.set(owner, onLost)
      await entry.ready
    },
  }
}

export const sessionLocks = createSessionLocks()

// The app's IndexedDB database 'dcmetronome', shared by every feature that keeps files in the browser:
//   sounds  uploaded sounds (keyPath id)
//   loops   recorded loop layers (keyPath id; the audio as a Blob field)
//   scores  imported score files (keyPath id; the bytes as a Blob field, which browsers load lazily)
//   meta    small values under explicit keys (a linked folder handle, a device id …)
// A version can never go down on an origin, so every store is created here, even before a feature uses it.

export const DB_NAME = 'dcmetronome'
/** v1: sounds. v2: loops, scores and meta. */
export const DB_VERSION = 2

export type StoreName = 'sounds' | 'loops' | 'scores' | 'meta'

/** Stores whose records carry their key in `id`; `meta` takes the key with each value. */
const ID_STORES: readonly StoreName[] = ['sounds', 'loops', 'scores']

/** IndexedDB is missing, blocked (private modes, sandboxed frames) or failed to open. */
export class StorageUnavailableError extends Error {
  constructor(options?: ErrorOptions) {
    super('Browser storage (IndexedDB) is unavailable, e.g. in private mode', options)
    this.name = 'StorageUnavailableError'
  }
}

let dbPromise: Promise<IDBDatabase> | null = null

/** The open database (created or upgraded as needed). Rejects with StorageUnavailableError; a later call retries. */
export function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    // Throws (or is missing) in some private modes and sandboxed iframes.
    if (typeof indexedDB === 'undefined') throw new StorageUnavailableError()
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      // Whatever version it comes from, create the stores it lacks; existing ones keep their data.
      const db = request.result
      for (const name of ID_STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta')
    }
    request.onsuccess = () => {
      const db = request.result
      // Let a newer version in another tab upgrade; the next call reopens.
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      db.onclose = () => {
        dbPromise = null
      }
      resolve(db)
    }
    request.onerror = () => reject(new StorageUnavailableError({ cause: request.error }))
  }).catch((error: unknown) => {
    // Allow a retry later instead of caching the failure forever.
    dbPromise = null
    throw error instanceof StorageUnavailableError ? error : new StorageUnavailableError({ cause: error })
  })
  return dbPromise
}

/**
 * Run one transaction over `names`; `body` issues requests and returns a getter for the result, read once the
 * transaction has committed (so a result is never reported for writes that were rolled back).
 */
export async function withStores<T>(
  names: readonly StoreName[],
  mode: IDBTransactionMode,
  body: (tx: IDBTransaction) => () => T,
): Promise<T> {
  const db = await openDb()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(names, mode)
    const result = body(tx)
    tx.oncomplete = () => resolve(result())
    tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'))
  })
}

/** withStores for a single store. */
export function withStore<T>(
  name: StoreName,
  mode: IDBTransactionMode,
  body: (store: IDBObjectStore) => () => T,
): Promise<T> {
  return withStores([name], mode, (tx) => body(tx.objectStore(name)))
}

/** A value of the `meta` store, or undefined when it is not set. */
export function getMeta<T>(key: string): Promise<T | undefined> {
  return withStore('meta', 'readonly', (store) => {
    const request = store.get(key)
    return () => request.result as T | undefined
  })
}

/** Set (or, with undefined, remove) a value of the `meta` store. Values must be structured-cloneable. */
export function setMeta(key: string, value: unknown): Promise<void> {
  return withStore('meta', 'readwrite', (store) => {
    if (value === undefined) store.delete(key)
    else store.put(value, key)
    return () => undefined
  })
}

/**
 * Delete the whole database (every store). Closes this tab's connection first so the delete is not blocked by it;
 * resolves once deleted, or when another tab still holds the database open (it goes when that one closes).
 */
export async function deleteDb(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const open = dbPromise
  dbPromise = null
  if (open) {
    try {
      ;(await open).close()
    } catch {
      // Never opened: nothing to close.
    }
  }
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(DB_NAME)
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
}

const DB_NAME = 'filen-comics-local-library'
const STORE = 'comics'
type SavedComic = { id: string; name: string; size: number; lastModified: number; blob: Blob; savedAt: number }
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('Could not open browser storage.'))
  })
}
function idFor(file: Pick<File, 'name' | 'size' | 'lastModified'>) { return file.name + ':' + file.size + ':' + file.lastModified }
export async function saveLocalComic(file: File): Promise<void> {
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const record: SavedComic = { id: idFor(file), name: file.name, size: file.size, lastModified: file.lastModified, blob: file, savedAt: Date.now() }
      const request = db.transaction(STORE, 'readwrite').objectStore(STORE).put(record)
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error || new Error('Could not save this comic.'))
    })
  } finally { db.close() }
}
export async function listLocalComics(): Promise<File[]> {
  const db = await openDatabase()
  try {
    const records = await new Promise<SavedComic[]>((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAll()
      request.onsuccess = () => resolve(request.result as SavedComic[])
      request.onerror = () => reject(request.error || new Error('Could not load saved comics.'))
    })
    return records.sort((a,b) => b.savedAt - a.savedAt).map(record => new File([record.blob], record.name, { type: record.blob.type, lastModified: record.lastModified }))
  } finally { db.close() }
}
export async function removeLocalComic(file: File): Promise<void> {
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const request = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(idFor(file))
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error || new Error('Could not remove this saved comic.'))
    })
  } finally { db.close() }
}

import { FilenSDK, type FilenSDKConfig } from '@filen/sdk'
export type ComicFile = { name: string; path: string; size: number }
const SESSION_KEY = 'filen-comics-auth-v1'
let client: FilenSDK | null = null

type SavedSession = Pick<FilenSDKConfig, 'apiKey' | 'masterKeys' | 'publicKey' | 'privateKey' | 'authVersion' | 'baseFolderUUID' | 'userId'>

function sessionFromConfig(config: FilenSDKConfig): SavedSession {
  const { apiKey, masterKeys, publicKey, privateKey, authVersion, baseFolderUUID, userId } = config
  if (!apiKey || !masterKeys?.length || !publicKey || !privateKey || !authVersion || !baseFolderUUID || !userId) {
    throw new Error('Filen did not return a complete reusable session.')
  }
  return { apiKey, masterKeys, publicKey, privateKey, authVersion, baseFolderUUID, userId }
}

export async function connectFilen(email: string, password: string, twoFactorCode?: string, rememberMe = false) {
  const sdk = new FilenSDK({ metadataCache: true, connectToSocket: false })
  await sdk.login({ email, password, ...(twoFactorCode ? { twoFactorCode } : {}) })
  client = sdk
  if (rememberMe) {
    try {
      const session = sessionFromConfig(sdk.config)
      localStorage.setItem(SESSION_KEY, JSON.stringify(session))
    } catch (error) {
      localStorage.removeItem(SESSION_KEY)
      throw error
    }
  } else {
    localStorage.removeItem(SESSION_KEY)
  }
  return sdk
}

export async function restoreFilenSession(): Promise<boolean> {
  const raw = localStorage.getItem(SESSION_KEY)
  if (!raw) return false
  try {
    const saved = JSON.parse(raw) as SavedSession
    const session = sessionFromConfig(saved)
    const sdk = new FilenSDK({ ...session, metadataCache: true, connectToSocket: false })
    client = sdk
    // A saved session is still valid when the device is offline. Only verify it
    // when Filen responds; never erase credentials because of a temporary outage.
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        sdk.fs().readdir({ path: '/' }),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Filen session check timed out')), 3000)
        })
      ])
      return true
    } finally {
      if (timeout) clearTimeout(timeout)
    }
  } catch (error) {
    client = null
    // Keep the saved credentials. A failed network check does not mean the
    // reusable session is invalid; the offline library can still be opened.
    throw error
  }
}

export function getFilen() {
  if (!client) throw new Error('Connect to Filen first.')
  return client
}
export async function listComics(path: string): Promise<{ folders: string[]; comics: ComicFile[] }> {
  const fs = getFilen().fs()
  const entries = await fs.readdir({ path })
  const folders: string[] = [], comics: ComicFile[] = []
  for (const entry of entries) {
    const fullPath = `${path.replace(/\/$/, '')}/${entry}`
    try {
      const stat = await fs.stat({ path: fullPath })
      if (stat.isDirectory()) folders.push(entry)
      else if (/\.(cbz|cbr)$/i.test(entry)) comics.push({ name: entry, path: fullPath, size: stat.size })
    } catch { /* Skip entries that cannot be inspected. */ }
  }
  return { folders: folders.sort(), comics: comics.sort((a, b) => a.name.localeCompare(b.name)) }
}
export async function readComicRange(path: string, position: number, length: number): Promise<Uint8Array> {
  if (length <= 0) return new Uint8Array()
  const result = await getFilen().fs().read({ path, position, length })
  return new Uint8Array(result as Uint8Array).subarray(0, length)
}
export async function readComic(path: string, size: number, onProgress?: (loaded: number) => void): Promise<Blob> {
  const chunkSize = 4 * 1024 * 1024
  const chunks: Uint8Array[] = []
  let loaded = 0
  while (loaded < size) {
    const length = Math.min(chunkSize, size - loaded)
    let timeout: ReturnType<typeof setTimeout> | undefined
    let chunk: Uint8Array
    try {
      chunk = await Promise.race([
        readComicRange(path, loaded, length),
        new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('Filen CBR download timed out after 45 seconds. Try again or open the comic locally.')), 45000) })
      ])
    } finally { if (timeout) clearTimeout(timeout) }
    if (!chunk.length) throw new Error('Filen returned an empty CBR download at ' + loaded + ' bytes of ' + size + '.')
    if (chunk.length !== length) throw new Error('CBR download stopped early at ' + (loaded + chunk.length) + ' of ' + size + ' bytes. Try again or open the original file locally.')
    chunks.push(chunk); loaded += chunk.length; onProgress?.(loaded)
  }
  return new Blob(chunks, { type: 'application/octet-stream' })
}
export function disconnectFilen() {
  client = null
  localStorage.removeItem(SESSION_KEY)
}

import { FilenSDK } from '@filen/sdk'
export type ComicFile = { name: string; path: string; size: number }
let client: FilenSDK | null = null
export async function connectFilen(email: string, password: string, twoFactorCode?: string) {
  const sdk = new FilenSDK({ metadataCache: true, connectToSocket: false })
  await sdk.login({ email, password, ...(twoFactorCode ? { twoFactorCode } : {}) })
  client = sdk
  return sdk
}
export function getFilen() { if (!client) throw new Error('Connect to Filen first.'); return client }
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
export async function readComic(path: string): Promise<Blob> {
  const bytes = await getFilen().fs().readFile({ path })
  return new Blob([bytes as BlobPart], { type: 'application/octet-stream' })
}
export function disconnectFilen() { client = null }

import { inflateSync } from 'fflate'

export type ZipPage = { name: string; method: number; compressedSize: number; size: number; localOffset: number }
export type RangeReader = (position: number, length: number) => Promise<Uint8Array>

function naturalCompare(a: string, b: string) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}
function isImage(name: string) {
  return /\.(jpe?g|png|webp|gif|avif)$/i.test(name) && !/(^|\/)(\.|__macosx|thumbs?)(\/|$)/i.test(name)
}
function decodeName(bytes: Uint8Array) {
  return new TextDecoder('utf-8').decode(bytes)
}
function u16(view: DataView, offset: number) { return view.getUint16(offset, true) }
function u32(view: DataView, offset: number) { return view.getUint32(offset, true) }

export async function indexCbz(size: number, read: RangeReader): Promise<ZipPage[]> {
  if (!Number.isSafeInteger(size) || size < 22) throw new Error('This CBZ archive is too small or has an invalid size.')
  const tailLength = Math.min(size, 22 + 65535 + 20)
  const tail = await read(size - tailLength, tailLength)
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  let eocd = -1
  for (let i = tail.length - 22; i >= Math.max(0, tail.length - 22 - 65535); i--) {
    if (u32(view, i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('Could not find the ZIP directory. This CBZ may use an unsupported ZIP64 layout.')
  const count = u16(view, eocd + 10)
  const directorySize = u32(view, eocd + 12)
  const directoryOffset = u32(view, eocd + 16)
  if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new Error('This CBZ uses ZIP64. ZIP64 support is not available in this reader yet.')
  }
  if (directoryOffset + directorySize > size) throw new Error('The CBZ directory contains invalid offsets.')
  const directory = await read(directoryOffset, directorySize)
  const dv = new DataView(directory.buffer, directory.byteOffset, directory.byteLength)
  const pages: ZipPage[] = []
  let offset = 0
  for (let i = 0; i < count && offset + 46 <= directory.length; i++) {
    if (u32(dv, offset) !== 0x02014b50) throw new Error('The CBZ directory is malformed.')
    const method = u16(dv, offset + 10)
    const compressedSize = u32(dv, offset + 20)
    const uncompressedSize = u32(dv, offset + 24)
    const nameLength = u16(dv, offset + 28)
    const extraLength = u16(dv, offset + 30)
    const commentLength = u16(dv, offset + 32)
    const localOffset = u32(dv, offset + 42)
    const name = decodeName(directory.subarray(offset + 46, offset + 46 + nameLength))
    if (isImage(name) && !name.endsWith('/')) pages.push({ name, method, compressedSize, size: uncompressedSize, localOffset })
    offset += 46 + nameLength + extraLength + commentLength
  }
  pages.sort((a, b) => naturalCompare(a.name, b.name))
  if (!pages.length) throw new Error('No supported page images were found in this CBZ.')
  return pages
}

export async function readCbzPage(page: ZipPage, read: RangeReader): Promise<Blob> {
  const header = await read(page.localOffset, 30)
  const hv = new DataView(header.buffer, header.byteOffset, header.byteLength)
  if (header.length < 30 || u32(hv, 0) !== 0x04034b50) throw new Error('A comic page has an invalid ZIP header.')
  const nameLength = u16(hv, 26)
  const extraLength = u16(hv, 28)
  const dataOffset = page.localOffset + 30 + nameLength + extraLength
  const compressed = await read(dataOffset, page.compressedSize)
  let data: Uint8Array
  if (page.method === 0) data = compressed
  else if (page.method === 8) data = inflateSync(compressed)
  else throw new Error(`Unsupported ZIP compression method ${page.method} for ${page.name}.`)
  if (page.size && data.byteLength !== page.size) throw new Error(`The extracted page ${page.name} has an unexpected size.`)
  return new Blob([data], { type: mime(page.name) })
}

export function pageMime(name: string) { return mime(name) }
function mime(name: string) {
  const ext = name.split('.').pop()?.toLowerCase()
  return ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : ext === 'avif' ? 'image/avif' : 'image/jpeg'
}

const DB_NAME = 'filen-comics-cache'
const STORE = 'covers'
function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
async function cacheGet(key: string): Promise<Blob | undefined> {
  try {
    const db = await openCache()
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key)
      request.onsuccess = () => resolve(request.result as Blob | undefined)
      request.onerror = () => reject(request.error)
    })
  } catch { return undefined }
}
async function cachePut(key: string, blob: Blob) {
  try {
    const db = await openCache()
    await new Promise<void>((resolve, reject) => {
      const request = db.transaction(STORE, 'readwrite').objectStore(STORE).put(blob, key)
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  } catch { /* Cover caching is optional; the reader still works without IndexedDB. */ }
}
export async function getCachedCover(key: string) { return cacheGet(key) }
export async function saveCachedCover(key: string, blob: Blob) { return cachePut(key, blob) }
export function coverCacheKey(path: string, size: number) { return `${path}::${size}` }

export async function extractComicCover(blob: Blob, filename: string): Promise<Blob> {
  const { Archive } = await import('libarchive.js')
  await Archive.init({ workerUrl: '/vendor/libarchive/worker-bundle.js' })
  const archive = await Archive.open(new File([blob], filename))
  const tree = await archive.extractFiles()
  const images: Array<{ name: string; file: any }> = []
  const collect = (node: any, prefix = '') => {
    if (!node || typeof node !== 'object') return
    for (const [name, value] of Object.entries(node)) {
      const path = prefix ? `${prefix}/${name}` : name
      if (isImage(path) && value && typeof (value as any).arrayBuffer === 'function') images.push({ name: path, file: value })
      else if (value && typeof value === 'object' && !(value instanceof File)) collect(value, path)
    }
  }
  collect(tree)
  images.sort((a, b) => naturalCompare(a.name, b.name))
  if (!images.length) throw new Error('No supported cover image was found in this comic.')
  const cover = images.find(item => item.name.toLowerCase().endsWith('/cover.jpg') || item.name.toLowerCase() === 'cover.jpg' || item.name.toLowerCase().endsWith('/cover.png') || item.name.toLowerCase() === 'cover.png') || images[0]
  return new Blob([await cover.file.arrayBuffer()], { type: mime(cover.name) })
}

export async function unpackComic(blob: Blob, filename: string): Promise<string[]> {
  const { Archive } = await import('libarchive.js')
  await Archive.init({ workerUrl: '/vendor/libarchive/worker-bundle.js' })
  const archive = await Archive.open(new File([blob], filename))
  const tree = await archive.extractFiles()
  const images: Array<{ name: string; file: any }> = []
  const collect = (node: any, prefix = '') => {
    if (!node || typeof node !== 'object') return
    for (const [name, value] of Object.entries(node)) {
      const path = prefix ? `${prefix}/${name}` : name
      if (isImage(path) && value && typeof (value as any).arrayBuffer === 'function') images.push({ name: path, file: value })
      else if (value && typeof value === 'object' && !(value instanceof File)) collect(value, path)
    }
  }
  collect(tree)
  images.sort((a, b) => naturalCompare(a.name, b.name))
  if (!images.length) throw new Error('No supported page images were found in this comic.')
  const urls: string[] = []
  try {
    for (const item of images) urls.push(URL.createObjectURL(new Blob([await item.file.arrayBuffer()], { type: mime(item.name) })))
    return urls
  } catch (error) {
    urls.forEach(URL.revokeObjectURL)
    throw error
  }
}

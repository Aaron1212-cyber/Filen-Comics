import { useEffect, useRef, useState } from 'react'
import { BookOpen, ChevronLeft, ChevronRight, Cloud, Folder, LogOut, Search, X, FilePlus, Bookmark, Trash2, Maximize2, Minimize2 } from 'lucide-react'
import type { ComicFile } from './filen'
import { coverCacheKey, getCachedCover, indexCbz, readCbzPage, saveCachedCover, type ZipPage } from './archive'
import { readComicRange } from './filen'
import { listLocalComics, removeLocalComic, saveLocalComic } from './localLibrary'

type View = 'library' | 'reader'
type ComicSearchResult = { title: string; url: string }
type ComicBookmarks = Record<string, { page: number; total: number; title: string; updatedAt: number }>
const BOOKMARKS_KEY = 'filen-comics-bookmarks-v1'
function loadBookmarks(): ComicBookmarks { try { return JSON.parse(localStorage.getItem(BOOKMARKS_KEY) || '{}') } catch { return {} } }
function saveBookmarks(value: ComicBookmarks) { localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(value)) }
export default function App() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [twoFactor, setTwoFactor] = useState('')
  const [connected, setConnected] = useState(false)
  const [authChecking, setAuthChecking] = useState(true)
  const [rememberMe, setRememberMe] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [path, setPath] = useState('/')
  const [folders, setFolders] = useState<string[]>([])
  const [comics, setComics] = useState<ComicFile[]>([])
  const [localComics, setLocalComics] = useState<File[]>([])
  const [localLibraryLoading, setLocalLibraryLoading] = useState(true)
  const [savingLocal, setSavingLocal] = useState(false)
  const [bookmarks, setBookmarks] = useState<ComicBookmarks>(() => loadBookmarks())
  const [localInputKey, setLocalInputKey] = useState(0)
  const [covers, setCovers] = useState<Record<string, string>>({})
  const [query, setQuery] = useState('')
  const [downloadQuery, setDownloadQuery] = useState('')
  const [downloadResults, setDownloadResults] = useState<ComicSearchResult[]>([])
  const [searchingDownloads, setSearchingDownloads] = useState(false)
  const [downloadingComic, setDownloadingComic] = useState<string | null>(null)
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null)
  const [downloadPhase, setDownloadPhase] = useState('')
  const [downloadDestination, setDownloadDestination] = useState<'filen' | 'device'>('filen')
  const downloaderUrl = (((import.meta as any).env?.VITE_DOWNLOADER_URL as string | undefined) || '').replace(/\/$/, '')
  const [view, setView] = useState<View>('library')
  const [immersive, setImmersive] = useState(false)
  const [pages, setPages] = useState<string[]>([])
  const [page, setPage] = useState(0)
  const [comicTitle, setComicTitle] = useState('')
  const [loadingLabel, setLoadingLabel] = useState('')
  const [activeComic, setActiveComic] = useState<ComicFile | null>(null)
  const [cbzPages, setCbzPages] = useState<ZipPage[]>([])
  const pageRequests = useRef(new Map<number, Promise<void>>())
  const pageStageRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef(0)
  const activeRangeReader = useRef<((position: number, length: number) => Promise<Uint8Array>) | null>(null)
  const pagesRef = useRef<string[]>([])
  const activeComicRef = useRef<ComicFile | null>(null)
  const viewRef = useRef<View>('library')
  pageRef.current = page
  pagesRef.current = pages
  activeComicRef.current = activeComic
  viewRef.current = view

  useEffect(() => {
    let cancelled = false
    void listLocalComics().then(files => { if (!cancelled) setLocalComics(files) }).catch(e => { if (!cancelled) setError('Could not restore local comics: ' + msg(e)) }).finally(() => { if (!cancelled) setLocalLibraryLoading(false) })
    const restore = async () => {
      try {
        const { restoreFilenSession } = await import('./filen')
        const restored = await restoreFilenSession()
        if (cancelled) return
        if (restored) {
          setConnected(true)
          await refresh('/')
        }
      } catch (e) {
        if (!cancelled) setError(msg(e))
      } finally {
        if (!cancelled) setAuthChecking(false)
      }
    }
    void restore()
    return () => { cancelled = true }
  }, [])

  async function refresh(nextPath = path) {
    setBusy(true); setError('')
    try {
      const { listComics } = await import('./filen')
      const result = await listComics(nextPath)
      setPath(nextPath); setFolders(result.folders); setComics(result.comics)
    } catch (e) { setError(msg(e)) }
    finally { setBusy(false) }
  }

  useEffect(() => {
    if (!connected || !comics.length) return
    let cancelled = false
    const created: string[] = []
    const load = async (comic: ComicFile) => {
      if (!/\.cbz$/i.test(comic.name)) return
      const key = coverCacheKey(comic.path, comic.size)
      let blob = await getCachedCover(key)
      if (!blob) {
        const read = (position: number, length: number) => readComicRange(comic.path, position, length)
        const entries = await indexCbz(comic.size, read)
        const preferred = entries.find(entry => /(^|\/)cover\.(jpe?g|png|webp)$/i.test(entry.name)) || entries[0]
        blob = await readCbzPage(preferred, read)
        await saveCachedCover(key, blob)
      }
      if (!cancelled) {
        const url = URL.createObjectURL(blob)
        created.push(url)
        setCovers(current => ({ ...current, [comic.path]: url }))
      }
    }
    const run = async () => {
      for (let i = 0; i < comics.length; i += 3) {
        await Promise.all(comics.slice(i, i + 3).map(c => load(c).catch(() => undefined)))
        if (cancelled) break
      }
    }
    void run()
    return () => { cancelled = true; created.forEach(URL.revokeObjectURL) }
  }, [connected, comics])

  async function searchExternalComics(e: React.FormEvent) {
    e.preventDefault()
    if (!downloaderUrl) { setError('The Render downloader service is not configured yet.'); return }
    if (downloadQuery.trim().length < 2) return
    setSearchingDownloads(true); setError(''); setDownloadResults([])
    try {
      const response = await fetch(`${downloaderUrl}/api/search?q=${encodeURIComponent(downloadQuery.trim())}`)
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.detail || 'Comic search failed.')
      const data = await response.json() as { results?: ComicSearchResult[] }
      setDownloadResults(Array.isArray(data.results) ? data.results : [])
      if (!data.results?.length) setError('No matching comics found.')
    } catch (e) { setError(msg(e)) }
    finally { setSearchingDownloads(false) }
  }

  async function downloadExternalComic(result: ComicSearchResult) {
    if (!downloaderUrl || downloadingComic) return
    setDownloadingComic(result.url); setDownloadProgress(0); setDownloadPhase('Finding a working download link… this can take up to a minute'); setError('')
    try {
      const response = await fetch(`${downloaderUrl}/api/download?post_url=${encodeURIComponent(result.url)}`)
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.detail || 'Comic download failed.')
      const disposition = response.headers.get('content-disposition') || ''
      const match = disposition.match(/filename="?([^";]+)"?/i)
      const safeFallback = result.title.replace(/[\\/:*?"<>|]/g, '').trim() + '.cbz'
      const total = Number(response.headers.get('content-length')) || 0
      const reader = response.body?.getReader()
      if (!reader) throw new Error('Your browser could not read the download stream.')
      const chunks: Uint8Array[] = []
      let received = 0
      setDownloadPhase('Downloading comic…')
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          chunks.push(value)
          received += value.length
          setDownloadProgress(total > 0 ? Math.min(99, Math.round(received / total * 100)) : null)
        }
      }
      const blob = new Blob(chunks, { type: 'application/octet-stream' })
      const file = new File([blob], match?.[1] || safeFallback, { type: 'application/octet-stream' })
      if (downloadDestination === 'filen') {
        setDownloadPhase('Download received. Uploading to Filen…'); setDownloadProgress(null)
        const { uploadComicFile } = await import('./filen')
        await uploadComicFile(file, path)
        setDownloadPhase('Refreshing Filen…')
        await refresh(path)
      } else {
        setDownloadProgress(100); setDownloadPhase('Preparing device download…')
        saveBlobToDevice(blob, file.name)
      }
    } catch (e) { setError((downloadDestination === 'filen' ? 'Could not save comic to Filen: ' : 'Could not save comic to your device: ') + msg(e)) }
    finally { setDownloadingComic(null); setDownloadProgress(null); setDownloadPhase('') }
  }

  async function login(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const { connectFilen } = await import('./filen')
      await connectFilen(email, password, twoFactor || undefined, rememberMe)
      setConnected(true); setPassword('')
      await refresh('/')
    } catch (e) { setError(msg(e)) }
    finally { setBusy(false) }
  }

  async function openSource(name: string, size: number, read: (position: number, length: number) => Promise<Uint8Array>, loadFull: (onProgress?: (loaded: number) => void) => Promise<Blob>, sourcePath: string) {
    setBusy(true); setLoadingLabel('Reading comic directory…'); setError('')
    activeRangeReader.current = read
    setActiveComic({ name, path: sourcePath, size }); setComicTitle(name); setCbzPages([]); setPages([])
    try {
      if (/\.cbz$/i.test(name)) {
        const entries = await indexCbz(size, read)
        setLoadingLabel('Loading first page…')
        const savedPage = Math.min(bookmarks[sourcePath]?.page ?? 0, entries.length - 1)
        const first = await readCbzPage(entries[savedPage], read)
        const urls = Array(entries.length).fill('') as string[]
        urls[savedPage] = URL.createObjectURL(first)
        setCbzPages(entries); setPages(urls); setPage(savedPage); setView('reader')
      } else {
        setLoadingLabel('Reading CBR archive… 0%')
        const blob = await loadFull(loaded => setLoadingLabel('Reading CBR archive… ' + Math.min(100, Math.round(loaded / Math.max(1, size) * 100)) + '%'))
        setLoadingLabel('Extracting CBR pages…')
        const { unpackComic } = await import('./archive')
        const urls = await unpackComic(blob, name)
        const savedPage = Math.min(bookmarks[sourcePath]?.page ?? 0, urls.length - 1)
        setCbzPages([]); setPages(urls); setPage(Math.max(0, savedPage)); setView('reader')
      }
    } catch (e) { setActiveComic(null); setError(msg(e)) }
    finally { setBusy(false); setLoadingLabel('') }
  }

  async function downloadFilenComic(comic: ComicFile) {
    if (downloadingComic) return
    setDownloadingComic('filen:' + comic.path); setError('')
    try {
      const { readComic } = await import('./filen')
      const blob = await readComic(comic.path, comic.size)
      saveBlobToDevice(blob, comic.name)
    } catch (e) { setError('Could not download from Filen: ' + msg(e)) }
    finally { setDownloadingComic(null) }
  }

  async function openComic(comic: ComicFile) {
    const read = (position: number, length: number) => readComicRange(comic.path, position, length)
    const loadFull = async (onProgress?: (loaded: number) => void) => {
      const { readComic } = await import('./filen')
      return readComic(comic.path, comic.size, onProgress)
    }
    await openSource(comic.name, comic.size, read, loadFull, 'filen:' + comic.path)
  }

  async function openLocalComic(file: File) {
    const read = async (position: number, length: number) => new Uint8Array(await file.slice(position, position + length).arrayBuffer())
    const loadFull = async (onProgress?: (loaded: number) => void) => { onProgress?.(file.size); return file }
    await openSource(file.name, file.size, read, loadFull, 'local:' + file.name + ':' + file.lastModified)
  }

  async function addLocalComics(files: FileList | null) {
    if (!files) return
    const accepted = Array.from(files).filter(file => /\.(cbz|cbr)$/i.test(file.name))
    if (!accepted.length) { setError('Choose a CBZ or CBR comic file.'); return }
    setSavingLocal(true); setError('')
    try {
      for (const file of accepted) await saveLocalComic(file)
      setLocalComics(await listLocalComics())
    } catch (e) { setError('Could not save local comic in this browser: ' + msg(e) + ' Make sure Safari website storage is available.') }
    finally { setSavingLocal(false); setLocalInputKey(key => key + 1) }
  }

  async function deleteSavedLocalComic(file: File) {
    if (!window.confirm('Remove ' + file.name + ' from this website? The original file on your device will not be touched.')) return
    try { await removeLocalComic(file); setLocalComics(await listLocalComics()) }
    catch (e) { setError('Could not remove saved comic: ' + msg(e)) }
  }

  useEffect(() => {
    if (view !== 'reader' || !activeComic || !cbzPages.length) return
    const read = activeRangeReader.current || ((position: number, length: number) => readComicRange(activeComic.path, position, length))
    const targets = [page + 1, page + 2, page + 3].filter(i => i < cbzPages.length)
    for (const index of targets) {
      if (pagesRef.current[index] || pageRequests.current.has(index)) continue
      const request = readCbzPage(cbzPages[index], read).then(blob => {
        if (viewRef.current !== 'reader' || activeComicRef.current?.path !== activeComic.path) return
        const url = URL.createObjectURL(blob)
        setPages(current => {
          if (current[index]) { URL.revokeObjectURL(url); return current }
          const next = [...current]; next[index] = url; return next
        })
      }).catch(e => { if (viewRef.current === 'reader' && activeComicRef.current?.path === activeComic.path) setError(msg(e)) }).finally(() => pageRequests.current.delete(index))
      pageRequests.current.set(index, request)
    }
  }, [view, activeComic, cbzPages, page])

  function bookmarkCurrentPage() {
    if (!activeComic) return
    const next = { ...bookmarks, [activeComic.path]: { page, total: pageCount, title: activeComic.name, updatedAt: Date.now() } }
    setBookmarks(next); saveBookmarks(next)
  }

  function closeReader() {
    pages.filter(Boolean).forEach(URL.revokeObjectURL)
    setPages([]); setCbzPages([]); setActiveComic(null); setPage(0); setImmersive(false); setView('library')
    pageRequests.current.clear(); activeRangeReader.current = null
  }
  async function logout() {
    closeReader()
    Object.values(covers).forEach(URL.revokeObjectURL)
    setCovers({})
    const { disconnectFilen } = await import('./filen')
    disconnectFilen(); setConnected(false); setFolders([]); setComics([]); setPath('/'); setPassword('')
  }

  const pageCount = pages.length

  useEffect(() => {
    if (view !== 'reader' || !activeComic || pageCount < 1) return
    const key = activeComic.path
    const progress = { page, total: pageCount, title: activeComic.name, updatedAt: Date.now() }
    setBookmarks(current => {
      const previous = current[key]
      if (previous?.page === page && previous.total === pageCount) return current
      const next = { ...current, [key]: progress }
      saveBookmarks(next)
      return next
    })
  }, [view, activeComic, page, pageCount])

  function scrollToPage(index: number) {
    const target = Math.max(0, Math.min(pageCount - 1, index))
    pageStageRef.current?.querySelector<HTMLElement>(`[data-page="${target}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  useEffect(() => {
    if (view !== 'reader') return
    const frame = requestAnimationFrame(() => scrollToPage(page))
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); scrollToPage(pageRef.current + 1) }
      if (e.key === 'ArrowLeft') { e.preventDefault(); scrollToPage(pageRef.current - 1) }
      if (e.key === 'Escape') closeReader()
    }
    window.addEventListener('keydown', onKey)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('keydown', onKey) }
  }, [view, activeComic])

  const visible = comics.filter(c => c.name.toLowerCase().includes(query.toLowerCase()))
  const crumbs = path.split('/').filter(Boolean)

  if (authChecking) return <main className="login-shell"><div className="login-card"><div className="brand"><div className="brand-icon"><BookOpen /></div><div><h1>Filen Comics</h1><p>Your cloud comic shelf</p></div></div><p className="muted">Checking your saved Filen session…</p></div></main>

  if (!connected) return <main className="login-shell"><div className="login-card">
    <div className="brand"><div className="brand-icon"><BookOpen /></div><div><h1>Filen Comics</h1><p>Your cloud comic shelf</p></div></div>
    <h2>Connect your Filen account</h2><p className="muted">Your login is used in this browser to connect directly to Filen. No intermediary account server is included.</p>
    <form onSubmit={login}>
      <label>Email<input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></label>
      <label>Password<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
      <label>2FA code <span className="optional">optional</span><input inputMode="numeric" autoComplete="one-time-code" value={twoFactor} onChange={e => setTwoFactor(e.target.value)} /></label>
      <label className="remember-row"><input type="checkbox" checked={rememberMe} onChange={e => setRememberMe(e.target.checked)} /> Stay logged in on this device</label>
      <button className="primary" disabled={busy}>{busy ? 'Connecting…' : 'Connect to Filen'}</button>
    </form>
    {error && <p className="error">{error}</p>}
    <p className="tiny">Stay logged in saves Filen session credentials in this browser, not your password. Anyone with access to this browser profile may be able to use the saved session. Log out to remove it.</p>
  </div></main>

  return <main className="app-shell">
    {view === 'library' ? <>
      <header className="topbar"><div className="brand compact"><div className="brand-icon"><BookOpen /></div><div><h1>Filen Comics</h1><p>Connected to Filen</p></div></div><button className="icon-btn" onClick={logout}><LogOut /></button></header>
      <section className="library-head"><div><span className="eyebrow">YOUR LIBRARY</span><h2>Comics</h2><p className="muted">Browse Filen or open comics stored on this device.</p></div><div className="count"><strong>{comics.length}</strong><span>in this folder</span></div></section>
      <div className="pathbar"><button className="crumb" onClick={() => refresh('/')}>Filen Drive</button>{crumbs.map((crumb, i) => <span className="crumb-wrap" key={i}><span className="slash">/</span><button className="crumb" onClick={() => refresh('/' + crumbs.slice(0, i + 1).join('/'))}>{crumb}</button></span>)}</div>
      <div className="toolbar"><div className="search"><Search /><input placeholder="Search this folder" value={query} onChange={e => setQuery(e.target.value)} /></div><button className="refresh" onClick={() => refresh()} disabled={busy}>Refresh</button><label className="local-add"><FilePlus size={16}/> Open local<input key={localInputKey} type="file" accept="*/*" multiple onChange={e => addLocalComics(e.target.files)} /></label></div>
      <section className="download-search">
        <div className="download-search-heading"><div><span className="eyebrow">COMIC SEARCH</span><h3>Find a comic to add</h3></div><span className="download-location">Saves to {path}</span></div>
        <div className="download-destination" role="group" aria-label="Download destination"><span>Download to</span><button type="button" disabled={!!downloadingComic} className={downloadDestination === 'filen' ? 'selected' : ''} onClick={() => setDownloadDestination('filen')}>Filen</button><button type="button" disabled={!!downloadingComic} className={downloadDestination === 'device' ? 'selected' : ''} onClick={() => setDownloadDestination('device')}>This device</button></div>
        <form className="download-search-form" onSubmit={searchExternalComics}>
          <input value={downloadQuery} onChange={e => setDownloadQuery(e.target.value)} placeholder="Search comic titles…" minLength={2} />
          <button className="primary" type="submit" disabled={!downloaderUrl || searchingDownloads || downloadQuery.trim().length < 2}>{searchingDownloads ? 'Searching…' : 'Search'}</button>
        </form>
        {!downloaderUrl && <p className="muted download-hint">Render downloader is not connected yet.</p>}
        {!!downloadingComic && <div className="download-status" role="status" aria-live="polite"><span className="download-status-text">{downloadProgress === null ? downloadPhase : `Receiving comic archive: ${downloadProgress}%`}</span>{downloadProgress !== null && <div className="download-progress-track"><div className="download-progress-fill" style={{ width: `${downloadProgress}%` }} /></div>}</div>}
        {downloadResults.length > 0 && <div className="download-results">{downloadResults.map(result => <div className="download-result" key={result.url}><span>{result.title}</span><button onClick={() => downloadExternalComic(result)} disabled={!!downloadingComic}>{downloadingComic === result.url ? (downloadProgress === null ? downloadPhase : `Downloading ${downloadProgress}%`) : downloadDestination === 'filen' ? 'Save to Filen' : 'Download to device'}</button></div>)}</div>}
      </section>
      {error && <p className="error">{error}</p>}
      {busy && <div className="loading">{loadingLabel || 'Loading Filen folder…'}</div>}
      {<><h3 className="section-label">Saved on this website</h3><p className="storage-note">Local comics are kept in this browser on this device. Removing one here never deletes the original file.</p>{(localLibraryLoading || savingLocal) && <div className="loading">{savingLocal ? 'Saving comic to this website…' : 'Restoring saved comics…'}</div>}<section className="comic-grid">{localComics.map((file, i) => <div className="local-comic-item" key={file.name + file.size + file.lastModified + i}><button className="comic-card" onClick={() => openLocalComic(file)}><div className="cover"><BookOpen/><span>{file.name.toLowerCase().endsWith('.cbr') ? 'CBR' : 'CBZ'}</span></div><strong>{file.name.replace(/\.(cbz|cbr)$/i, '')}</strong><small>{size(file.size)} · Saved locally{bookmarks['local:' + file.name + ':' + file.lastModified] ? ' · Page ' + (bookmarks['local:' + file.name + ':' + file.lastModified].page + 1) + ' saved' : ''}</small></button><button className="remove-local" title="Remove from website only" aria-label={'Remove ' + file.name + ' from website'} onClick={() => deleteSavedLocalComic(file)}><Trash2 size={15}/><span>Remove</span></button></div>)}</section></>}{folders.length > 0 && <section className="folder-grid">{folders.map(folder => <button className="folder-card" key={folder} onClick={() => refresh(path === '/' ? '/' + folder : path + '/' + folder)}><Folder /><span>{folder}</span><ChevronRight /></button>)}</section>}
      <section className="comic-grid">{visible.map(comic => <div className="filen-comic-item" key={comic.path}><button className="comic-card" onClick={() => openComic(comic)}>
        <div className="cover">{covers[comic.path] ? <img src={covers[comic.path]} alt="" loading="lazy" /> : <><BookOpen /><span>{comic.name.toLowerCase().endsWith('.cbr') ? 'CBR' : 'CBZ'}</span></>}</div>
        <strong>{comic.name.replace(/\.(cbz|cbr)$/i, '')}</strong><small>{size(comic.size)}{bookmarks['filen:' + comic.path] ? ' · Page ' + (bookmarks['filen:' + comic.path].page + 1) + ' saved' : ''}</small>
      </button><button className="download-filen-comic" onClick={() => downloadFilenComic(comic)} disabled={!!downloadingComic}>{downloadingComic === 'filen:' + comic.path ? 'Downloading…' : 'Download to device'}</button></div>)}</section>
      {!busy && !folders.length && !visible.length && <div className="empty"><Cloud /><h3>No comics in this folder</h3><p>Open a folder in Filen or use Open local to read a CBZ/CBR from this device.</p></div>}
    </> : <section className={"reader" + (immersive ? " immersive" : "")}>
      <header className="reader-bar"><button className="icon-btn" onClick={closeReader}><X /></button><div className="reader-name">{comicTitle}</div><span className="page-count">{page + 1} / {pageCount}</span><button className="reader-mode-btn" onClick={() => setImmersive(value => !value)} title={immersive ? "Exit full screen" : "Enter full screen"} aria-label={immersive ? "Exit full screen" : "Enter full screen"}>{immersive ? <Minimize2 size={17}/> : <Maximize2 size={17}/>}</button><button className={'bookmark-btn' + (bookmarks[activeComic?.path || '']?.page === page ? ' saved' : '')} onClick={bookmarkCurrentPage} title="Bookmark this page"><Bookmark size={17}/><span>Bookmark</span></button></header>
      <div className="page-stage" ref={pageStageRef} onScroll={e => {
        const root = e.currentTarget
        const marker = Array.from(root.querySelectorAll<HTMLElement>('[data-page]')).find(el => el.getBoundingClientRect().bottom > root.getBoundingClientRect().top + 80)
        if (marker) { const next = Number(marker.dataset.page); setPage(current => current === next ? current : next) }
      }}>
        {pages.map((url, index) => <div className="comic-page" data-page={index} key={index}>
          {url ? <img src={url} alt={`Page ${index + 1}`} draggable={false} /> : <div className="page-placeholder"><span>Loading page {index + 1}…</span></div>}
        </div>)}
      </div>
      {immersive && <button className="immersive-exit" onClick={() => setImmersive(false)} aria-label="Show reader controls"><Minimize2 size={17}/><span>Show controls</span></button>}
      <footer className="reader-footer"><input aria-label="Page" type="range" min="0" max={Math.max(0, pageCount - 1)} value={page} onChange={e => scrollToPage(Number(e.target.value))} /><div><button onClick={() => scrollToPage(page - 1)} disabled={page === 0}>Previous page</button><button onClick={() => scrollToPage(page + 1)} disabled={page === pageCount - 1}>Next page</button></div></footer>
    </section>}
  </main>
}
function saveBlobToDevice(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
function msg(e: unknown) { return e instanceof Error ? e.message : String(e) }
function size(n?: number) {
  if (!n) return 'Comic archive'
  const units = ['B', 'KB', 'MB', 'GB']; let i = 0, value = n
  while (value >= 1024 && i < 3) { value /= 1024; i++ }
  return `${value.toFixed(i ? 1 : 0)} ${units[i]}`
}

// The Filen SDK imports fs-extra even in its browser build. Its browser
// paths do not use local Node filesystem operations; importing the real
// package pulls graceful-fs, which expects fs.realpath.native to exist.
// Keep those Node-only methods unavailable rather than loading that package.
function unavailable(method: string): never {
  throw new Error(`Filen SDK attempted Node-only filesystem operation in browser: ${method}`)
}

const browserFs = {
  rm: (..._args: unknown[]) => unavailable('rm'),
  mkdir: (..._args: unknown[]) => unavailable('mkdir'),
  ensureDir: (..._args: unknown[]) => unavailable('ensureDir'),
  exists: (..._args: unknown[]) => unavailable('exists'),
  stat: (..._args: unknown[]) => unavailable('stat'),
  open: (..._args: unknown[]) => unavailable('open'),
  read: (..._args: unknown[]) => unavailable('read'),
  createWriteStream: (..._args: unknown[]) => unavailable('createWriteStream'),
  constants: { R_OK: 4 }
}

export default browserFs

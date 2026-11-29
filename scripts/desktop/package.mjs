import { buildPhotoPlaces } from './build-photo-places.mjs'
import { buildEnkiBracket } from './build-enki-bracket.mjs'
import { packager } from '@electron/packager'
import { checkBundle, checkArchiveSignature } from './check-bundle.mjs'
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync, createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve, dirname, relative } from 'node:path'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'

// Only application code, built public assets, explicit runtime dependencies and the
// verified official Node executable enter the package. No .env, data, logs or corpus.
const root = process.cwd(), stage = resolve(process.env.WORLDVIEW_DESKTOP_STAGE_DIR ?? 'data/desktop/staging'), out = resolve(process.env.WORLDVIEW_DESKTOP_RELEASE_DIR ?? 'data/desktop/releases')
const nodeRoot = resolve(`data/tools/desktop-node/26.5.0-${process.platform}-${process.arch}`)
if (!existsSync(join(root, 'dist/index.html')) || !existsSync(join(nodeRoot, 'bin/node'))) throw new Error('Build the app and prepare its official Node runtime before packaging.')
await rm(stage, { recursive: true, force: true }); await mkdir(join(stage, 'runtime'), { recursive: true })
await Promise.all([
  cp(join(root, 'dist'), join(stage, 'dist'), { recursive: true, verbatimSymlinks: true }),
  cp(join(root, 'electron'), join(stage, 'electron'), { recursive: true, verbatimSymlinks: true }),
  cp(join(root, 'server'), join(stage, 'runtime/server'), { recursive: true, verbatimSymlinks: true }),
  cp(join(root, 'src'), join(stage, 'runtime/src'), { recursive: true, verbatimSymlinks: true }),
  cp(join(root, 'scripts'), join(stage, 'runtime/scripts'), { recursive: true, verbatimSymlinks: true, filter: (path) => !path.endsWith('/node_modules') && !path.includes('/desktop/staging') && !path.includes('/__pycache__') && !path.endsWith('.pyc') }),
  cp(join(root, 'extensions/worldview-reader'), join(stage, 'runtime/extensions/worldview-reader'), { recursive: true, verbatimSymlinks: true }),
])
buildPhotoPlaces(join(stage, 'electron/photo-places.node'))
buildEnkiBracket(join(stage, 'electron/enki-bracket.node'))
await mkdir(join(stage, 'runtime/node/bin'), { recursive: true })
await cp(join(nodeRoot, 'bin/node'), join(stage, 'runtime/node/bin/node'))
await cp(join(nodeRoot, 'LICENSE'), join(stage, 'runtime/node/LICENSE'))
await cp(join(nodeRoot, 'worldview-runtime.json'), join(stage, 'runtime/node/worldview-runtime.json'))
const shortcut=spawnSync('/usr/bin/xcrun',['clang','-O2',join(root,'electron/helper-shortcut.c'),'-framework','Carbon','-o',join(stage,'electron/helper-shortcut')],{stdio:'inherit'})
if(shortcut.status!==0)throw Error('The macOS shortcut checker could not be built.')
const ocr=spawnSync('/usr/bin/xcrun',['swiftc','-O',join(root,'electron/helper-ocr.swift'),'-o',join(stage,'electron/helper-ocr')],{stdio:'inherit'})
if(ocr.status!==0)throw Error('The local screen recognition helper could not be built.')
const roots = ['sharp', '@modelcontextprotocol/sdk', 'sqlite-vec', 'zod', 'fflate', '@huggingface/transformers']
const packages = new Map()
async function dependency(name, from = root, optional = false) {
  let folder
  try {
    const require = createRequire(join(from, 'package.json'))
    for (const location of require.resolve.paths(name) ?? []) {
      const candidate = join(location, name, 'package.json')
      if (existsSync(candidate)) { folder = dirname(candidate); break }
    }
    if (!folder) throw new Error(`Cannot locate required desktop dependency ${name}`)
  } catch (error) { if (optional) return; throw error }
  const metadata = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'))
  if (packages.has(folder)) return
  packages.set(folder, { folder, name: metadata.name, version: metadata.version })
  for (const [child] of Object.entries(metadata.dependencies ?? {})) await dependency(child, folder)
  for (const [child] of Object.entries(metadata.optionalDependencies ?? {})) await dependency(child, folder, true)
}
for (const name of roots) await dependency(name)
for (const value of packages.values()) await cp(value.folder, join(stage, 'runtime/node_modules', relative(join(root, 'node_modules'), value.folder)), { recursive: true, verbatimSymlinks: true, filter: (path) => !path.includes('/.cache/') && !path.includes('/__tests__/') })
await writeFile(join(stage, 'runtime/package.json'), JSON.stringify({ name: 'worldview-runtime', private: true, type: 'module', dependencies: Object.fromEntries(roots.map((name) => [name, [...packages.values()].find((value) => value.folder === join(root, 'node_modules', name)).version])) }, null, 2)+'\n')
await writeFile(join(stage, 'package.json'), JSON.stringify({ name: 'worldview-desktop', productName: 'Worldview', version: JSON.parse(await readFile(join(root, 'electron/package.json'), 'utf8')).version, main: 'electron/main.cjs', private: true }, null, 2)+'\n')
await mkdir(out, { recursive: true })
const temporaryOutput = await mkdtemp(join(tmpdir(), 'worldview-desktop-build-'))
const electronVersion = '45.4.1'
const electronZipDir = process.env.WORLDVIEW_ELECTRON_ZIP_DIR
if (electronZipDir) {
  const archive = `electron-v${electronVersion}-darwin-${process.arch}.zip`
  const checksums = JSON.parse(await readFile(join(root, 'node_modules/electron/checksums.json'), 'utf8'))
  const digest = createHash('sha256')
  for await (const bytes of createReadStream(join(electronZipDir, archive))) digest.update(bytes)
  if (digest.digest('hex') !== checksums[archive]) throw new Error('Cached Electron archive does not match the installed Electron checksum.')
}
const targets = await packager({ dir: stage, out: temporaryOutput, name: 'Worldview', appBundleId: 'org.mindcorpus.worldview', protocols: [{ name: 'Open Worldview', schemes: ['worldview-local'] }], appCategoryType: 'public.app-category.productivity', icon: existsSync(resolve('data/desktop/Worldview.icns')) ? resolve('data/desktop/Worldview.icns') : undefined, platform: 'darwin', arch: process.arch, electronVersion, electronZipDir, asar: false, prune: false, overwrite: true, darwinDarkModeSupport: true, extendInfo: { NSContactsUsageDescription: 'Match contact names to existing people in your local CRM. Worldview checks names only.', NSPhotoLibraryUsageDescription: 'Show the locations and dates of the photos you choose to share in your local Worldview map.', NSAppleEventsUsageDescription: 'Read the visible profile in the Dia tab you select for Add to Worldview.', NSMicrophoneUsageDescription: 'Record an explicit voice note for local transcription in your selected Worldview workspace.' } })
for (const target of targets) await checkBundle(join(target, 'Worldview.app'))
const report = { schemaVersion: 1, builtAt: new Date().toISOString(), electron: '45.4.1', node: JSON.parse(await readFile(join(nodeRoot, 'worldview-runtime.json'), 'utf8')), platform: process.platform, arch: process.arch, directories: [join(out, 'Worldview-darwin-' + process.arch)], runtimeDependencies: Object.fromEntries([...packages.values()].map((value) => [`${value.name}@${value.version}`, value.version])), privateDataIncluded: false, cloudAi: 'off' }
for (const target of targets) {
  const app = join(target, 'Worldview.app'), destination = join(out, 'Worldview-darwin-' + process.arch)
  const zip = join(out, `Worldview-mac-${process.arch}.zip`), temporary = `${zip}.tmp`
  spawnSync('/usr/bin/xattr', ['-d', 'com.apple.FinderInfo', app], { stdio: 'ignore' })
  const signed = spawnSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  if (signed.status !== 0) throw new Error('The local ad-hoc app signature could not be created.')
  const verify = path => spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', path], { encoding: 'utf8' })
  if (verify(app).status !== 0) throw new Error('The local app signature did not verify.')
  try {
    const compressed = spawnSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, temporary], { stdio: 'inherit' })
    if (compressed.status !== 0) throw new Error('The desktop app was packaged, but its download archive could not be created.')
    await checkArchiveSignature(temporary)
    await rename(temporary, zip)
  } finally {
    await rm(temporary, { force: true })
  }
  await rm(destination, { recursive: true, force: true })
  await cp(target, destination, { recursive: true, verbatimSymlinks: true })
  const copied = verify(join(destination, 'Worldview.app'))
  report.copiedBundleSignatureVerified = copied.status === 0
  if (report.copiedBundleSignatureVerified) console.log(`Verified desktop app: ${join(destination, 'Worldview.app')}`)
  else console.warn('The release folder copy failed signature verification. The extracted ZIP passed.', copied.stderr?.trim())
  console.log(`Desktop download: ${zip}`)
}

report.signing = { type: 'ad-hoc', verified: true, extractedArchiveVerified: true, notarized: false }; await writeFile(join(out, 'worldview-desktop-build.json'), JSON.stringify(report, null, 2)+'\n')

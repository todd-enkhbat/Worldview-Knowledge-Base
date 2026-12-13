// Replay UI and persistence checks against the source shipped inside a macOS review build.
import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const app = process.argv[2]
if (!app?.endsWith('.app')) throw new Error('Pass the path to an extracted Worldview.app.')
const bundle = join(resolve(app), 'Contents/Resources/app')
const runtime = join(bundle, 'runtime')
const node = join(runtime, 'node/bin/node')
await stat(node)
const { version } = JSON.parse(await readFile(join(bundle, 'package.json'), 'utf8'))
const suites = [
  'tests/crm/store.test.ts',
  'tests/crm/workspaceUi.test.tsx',
  'tests/hud/localCapture.test.tsx',
  'tests/workspace/navigationState.test.tsx',
  'tests/workspace/workbench.test.tsx',
  'tests/writing/export.test.ts',
  'tests/writing/workflows.test.tsx',
  'tests/writing/crmMentionSearch.test.ts',
  'tests/writing/crmMentions.test.tsx',
  'tests/world/graphLabels.test.ts',
  'tests/reading/readerProfileData.test.ts',
  'tests/reading/profileDataProtocol.test.ts',
]

const work = await mkdtemp(join(tmpdir(), 'worldview-packaged-workflows-'))
try {
  for (const area of ['src', 'server', 'extensions']) {
    await cp(join(runtime, area), join(work, area), { recursive: true })
  }
  // The service runs on the bundle's Node and dependencies. The mounted components
  // use the checkout's React and Vitest tooling, which is absent from the desktop runtime.
  await symlink(join(runtime, 'node_modules'), join(work, 'server/node_modules'), 'dir')
  await symlink(join(root, 'node_modules'), join(work, 'node_modules'), 'dir')
  await cp(join(root, 'tsconfig.json'), join(work, 'tsconfig.json'))
  await writeFile(join(work, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  for (const file of suites) {
    await mkdir(dirname(join(work, file)), { recursive: true })
    await cp(join(root, file), join(work, file))
  }
  await writeFile(join(work, 'vite.config.ts'), `import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
// PDF.js worker, font and character-map URLs resolve outside the temporary project.
export default defineConfig({ plugins: [react()], cacheDir: '.vite',
  server: { fs: { allow: ['.', ${JSON.stringify(join(root, 'node_modules/pdfjs-dist'))}] } },
  test: { testTimeout: 60000 } })
`)
  console.log('Testing packaged Worldview ' + version)
  const result = spawnSync(node, [join(root, 'node_modules/vitest/vitest.mjs'), 'run', '--maxWorkers=3', ...suites], {
    cwd: work, stdio: 'inherit',
  })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally {
  await rm(work, { recursive: true, force: true })
}

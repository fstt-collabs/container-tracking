import { execFileSync } from 'node:child_process'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Only show credentials from this user's private, running demo directories.
const live = new Set(execFileSync('docker', ['ps', '--filter', 'label=portline.presentation',
  '--format', '{{.Label "com.docker.compose.project"}}'], {encoding:'utf8'}).split('\n'))
let found = false
for (const name of await readdir(tmpdir())) {
  if (!/^portline-organizations-\w{6}$/.test(name)) continue
  const dir = join(tmpdir(), name)
  const info = await lstat(dir).catch(() => null)
  if (!info?.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077)) continue
  for (const project of live) {
    if (!/^traceability-e2e-[a-f0-9-]+$/.test(project)) continue
    const text = await readFile(join(dir, `${project}.txt`), 'utf8').catch(() => null)
    if (!text) continue
    console.log(text)
    found = true
  }
}
if (!found) {
  console.error('No demo accounts ready. Start just demo or just demo-sim and wait for setup to finish.')
  process.exitCode = 1
}

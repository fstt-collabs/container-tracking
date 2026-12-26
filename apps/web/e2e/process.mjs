import { spawn } from 'node:child_process'

export function run(command, args, { cwd, env, signal, capture = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd, env, signal, windowsHide: true,
      stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    })
    let stdout = ''
    if (child.stdout) {
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', chunk => { stdout += chunk })
    }
    child.once('error', reject)
    child.once('close', (code, signalName) => {
      if (code === 0) resolve(stdout.trim())
      else reject(new Error(command + ' exited with ' + (signalName ?? code)))
    })
  })
}

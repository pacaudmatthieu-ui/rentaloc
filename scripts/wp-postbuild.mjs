// Après `vite build --mode wp` : écrit dist-wp/version.json (identifiant du
// commit + date) et copie le chargeur wp/loader.js dans dist-wp/.
import { execSync } from 'node:child_process'
import { copyFileSync, writeFileSync } from 'node:fs'

let sha = 'dev'
try {
  sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
} catch {
  /* hors dépôt git : version "dev" */
}
const version = `${sha}-${Date.now().toString(36)}`
writeFileSync('dist-wp/version.json', JSON.stringify({ version, builtAt: new Date().toISOString() }) + '\n')
copyFileSync('wp/loader.js', 'dist-wp/loader.js')
console.log(`dist-wp/version.json → ${version} ; loader.js copié`)

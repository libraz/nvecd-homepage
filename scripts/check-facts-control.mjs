// Control for check-facts: the site documents the released version, so a core
// working tree that is already preparing the next release must not move what
// the check expects. Clones ../nvecd into a temporary directory, bumps
// src/client/export.h past the latest tag, and asserts that the check still
// passes against the tag, then fails once no tag is left. The clone shares
// ../nvecd's objects through hard links and is left in the system temporary
// directory, which the OS clears.
//
// Usage: node scripts/check-facts-control.mjs
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const source = path.resolve(root, '../nvecd')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nvecd-facts-'))
const clone = path.join(dir, 'nvecd')
const git = (...args) => execFileSync('git', ['-C', clone, ...args], { encoding: 'utf-8' }).trim()

const check = () =>
  spawnSync(process.execPath, [path.join(root, 'scripts/check-facts.mjs')], {
    encoding: 'utf-8',
    env: { ...process.env, NVECD_CORE: clone }
  })

let failed = false
const expect = (label, ok, output) => {
  console.log(`${ok ? 'ok' : 'FAIL'}: ${label}`)
  if (!ok) {
    failed = true
    console.log(output)
  }
}

{
  execFileSync('git', ['clone', '--quiet', '--local', source, clone])
  const tag = git('describe', '--tags', '--abbrev=0')
  git('checkout', '--quiet', tag)
  const header = path.join(clone, 'src/client/export.h')
  fs.writeFileSync(header, fs.readFileSync(header, 'utf-8').replace(/(NVECDCLIENT_VERSION_STRING ")[^"]+"/, '$199.0.0"'))

  const ahead = check()
  expect(
    `working tree ahead of ${tag}: the check expects ${tag}`,
    ahead.status === 0 && ahead.stdout.includes(`checked against ${tag}`),
    ahead.stdout + ahead.stderr
  )

  git('tag', '-d', ...git('tag', '--list').split('\n'))
  const untagged = check()
  expect(
    'no tag: the check reads the working tree and rejects 99.0.0',
    untagged.status !== 0 && untagged.stderr.includes('latest release is 99.0.0'),
    untagged.stdout + untagged.stderr
  )
}

console.log(`clone left at ${clone}`)

process.exit(failed ? 1 : 0)

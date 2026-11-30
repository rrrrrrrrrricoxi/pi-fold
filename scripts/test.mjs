#!/usr/bin/env node
// Every test runs in a fresh process: native prototype adapters cannot mask cleanup failures in other suites.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const directory = fileURLToPath(new URL('../tests/', import.meta.url));
const suites = (await readdir(directory)).filter(name => name.endsWith('.test.mjs')).sort();
if (suites.length === 0) throw new Error(`No regression suites found in ${directory}`);
for (const name of suites) {
  const result = spawnSync(process.execPath, [path.join(directory, name)], { cwd: directory, env: process.env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log('Pi Fold native regression suites passed');

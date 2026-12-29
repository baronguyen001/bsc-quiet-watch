import { readFile, rename, writeFile } from 'node:fs/promises';

// Where `watch` stopped reading new approvals, so that a restart reports the blocks it skipped.
// Holds wallet addresses, block numbers and spender addresses. No keys.

/** The saved position of each wallet on this chain. A missing file means a first run. */
export async function loadState(file, chainId) {
  let saved;
  try {
    saved = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return new Map();
    throw new Error(`Cannot read ${file}: ${error.message}`);
  }
  return new Map(Object.entries(saved[chainId] ?? {}));
}

/** Keeps the other chains and wallets in the file. Written aside first, so a crash cannot leave half a file. */
export async function saveState(file, chainId, tracked) {
  let saved = {};
  try {
    saved = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  saved[chainId] ??= {};
  for (const [wallet, { next, spenders }] of tracked) {
    if (next !== undefined) saved[chainId][wallet] = { next, spenders: [...spenders] };
  }
  await writeFile(`${file}.tmp`, JSON.stringify(saved));
  await rename(`${file}.tmp`, file);
}

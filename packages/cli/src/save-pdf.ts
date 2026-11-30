import { open, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export type SavePDF = (bytes: Uint8Array, filename: string) => Promise<string>;

export function defaultPDFFilename(endpoint: string): string {
  const host = new URL(endpoint).hostname.replace(/[^a-z0-9.-]/giu, '-');
  const time = new Date().toISOString().replace(/[:.]/gu, '-');
  return `agentopia-${host}-${time}-${randomUUID().slice(0, 8)}.pdf`;
}

/** Exclusive creation protects existing files; remove an incomplete write on failure. */
export const savePDF: SavePDF = async (bytes, filename) => {
  const path = resolve(filename);
  const file = await open(path, 'wx', 0o600);
  try {
    await file.writeFile(bytes);
    await file.close();
  } catch (error) {
    await file.close().catch(() => {});
    await unlink(path).catch(() => {});
    throw error;
  }
  return path;
};

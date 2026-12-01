import { describe, expect, it, vi } from 'vitest';
import { readResponseBytes } from './local-api.ts';

describe('bounded upstream responses', () => {
  it('preserves binary chunks at the exact byte limit and releases the stream', async () => {
    const response = new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new Uint8Array([0, 255]));
      controller.enqueue(new Uint8Array([128, 10]));
      controller.close();
    } }));
    expect(await readResponseBytes(response, 4)).toEqual(Buffer.from([0, 255, 128, 10]));
    expect(response.body!.locked).toBe(false);
  });

  it('cancels an oversized stream and releases its reader', async () => {
    const cancel = vi.fn();
    const response = new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('é'));
    }, cancel }));
    await expect(readResponseBytes(response, 1)).rejects.toThrow('Oversized response');
    expect(cancel).toHaveBeenCalledOnce();
    expect(response.body!.locked).toBe(false);
  });

  it('releases the reader when the upstream fails', async () => {
    const response = new Response(new ReadableStream({ start(controller) {
      controller.error(new Error('Disconnected'));
    } }));
    await expect(readResponseBytes(response, 100)).rejects.toThrow('Disconnected');
    expect(response.body!.locked).toBe(false);
  });

  it('rejects a missing response body', async () => {
    await expect(readResponseBytes(new Response(null), 100)).rejects.toThrow('Empty response');
  });
});

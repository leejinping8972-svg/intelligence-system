import { afterEach, describe, expect, it, vi } from 'vitest';

import { createReadRequestScope } from '../apps/web-antd/src/views/intelligence/read-request-scope';

afterEach(() => vi.useRealTimers());

describe('read request cancellation scope', () => {
  it('aborts a replaced read and leaves the new request active', () => {
    const requests = createReadRequestScope();
    const old = requests.begin();
    const next = requests.begin();
    expect(old.aborted).toBe(true);
    expect(next.aborted).toBe(false);
    requests.cancel();
    expect(next.aborted).toBe(true);
  });

  it('debounces rapid search edits and aborts the preceding response immediately', async () => {
    vi.useFakeTimers();
    const requests = createReadRequestScope();
    const old = requests.begin();
    const read = vi.fn();
    requests.schedule(read);
    expect(old.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    requests.schedule(read);
    await vi.advanceTimersByTimeAsync(249);
    expect(read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledOnce();
  });

  it('an immediate request clears the pending debounce instead of issuing it twice', async () => {
    vi.useFakeTimers();
    const requests = createReadRequestScope();
    const delayed = vi.fn();
    requests.schedule(delayed);
    const immediate = requests.begin();
    await vi.advanceTimersByTimeAsync(500);
    expect(delayed).not.toHaveBeenCalled();
    expect(immediate.aborted).toBe(false);
  });

  it('closing the scope clears scheduled work and does not reuse an aborted signal', async () => {
    vi.useFakeTimers();
    const requests = createReadRequestScope();
    const delayed = vi.fn();
    requests.schedule(delayed);
    requests.cancel();
    await vi.runAllTimersAsync();
    expect(delayed).not.toHaveBeenCalled();
    expect(requests.begin().aborted).toBe(false);
  });
});

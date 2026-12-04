// A scope belongs to read requests only; cancelling it never cancels a save.
export function createReadRequestScope() {
  let controller: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    controller?.abort();
    controller = undefined;
  }
  return {
    cancel,
    begin() {
      cancel();
      controller = new AbortController();
      return controller.signal;
    },
    schedule(read: () => void, delay = 250) {
      cancel();
      timer = setTimeout(() => {
        timer = undefined;
        read();
      }, delay);
    },
  };
}

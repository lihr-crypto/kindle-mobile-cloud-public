// Bound the whole operation, including response bodies and sources that ignore abort.
export async function withDeadline(operation, milliseconds, message) {
  const controller = new AbortController();
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error(message)); }, milliseconds);
    });
    return await Promise.race([Promise.resolve().then(() => operation(controller.signal)), timeout]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

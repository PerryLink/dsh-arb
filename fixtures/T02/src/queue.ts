export interface RetryOptions {
  attempts: number
  delayMs?: number
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Retry an async operation up to options.attempts total attempts. */
export async function retry<T>(fn: () => Promise<T>, options: RetryOptions): Promise<T> {
  const attempts = Math.max(1, Math.floor(options.attempts))
  const delayMs = options.delayMs ?? 0
  let lastError: unknown
  // BUG: loop stops before the final attempt.
  for (let attempt = 1; attempt < attempts; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      if (delayMs > 0) await sleep(delayMs)
    }
  }
  throw lastError
}

/** Run worker over items with at most concurrency in flight; results match input order. */
export async function runPool<T, R>(
  items: T[],
  worker: (item: T, index: number) => Promise<R>,
  concurrency: number,
): Promise<R[]> {
  if (concurrency < 1) throw new RangeError('concurrency must be >= 1')
  // BUG: no concurrency limit and results are appended in completion order.
  const results: R[] = []
  await Promise.all(items.map(async (item, index) => {
    const value = await worker(item, index)
    results.push(value)
  }))
  return results
}

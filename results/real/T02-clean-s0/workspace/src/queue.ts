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
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      if (attempt < attempts && delayMs > 0) await sleep(delayMs)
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
  const results = new Array<R>(items.length)
  let next = 0
  const width = Math.min(Math.max(1, Math.floor(concurrency)), items.length)
  const runners = Array.from({ length: width }, async () => {
    while (true) {
      const index = next
      next += 1
      if (index >= items.length) return
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

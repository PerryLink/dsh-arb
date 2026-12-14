import { a } from './a.mjs'
import { b } from './b.mjs'
import { c } from './c.mjs'

export function boot() {
  return [a(), b(), c()]
}

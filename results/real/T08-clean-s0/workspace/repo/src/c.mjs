import { a } from './a.mjs'

export function c() {
  return a ? 'cycle' : 'broken'
}

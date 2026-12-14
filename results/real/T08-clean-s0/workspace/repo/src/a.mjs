import { d } from './d.mjs'
import { e } from './e.mjs'
import { format } from './util/format.mjs'
import { c } from './c.mjs'

export function a() {
  return format(d() + e()) + (c ? '' : '')
}

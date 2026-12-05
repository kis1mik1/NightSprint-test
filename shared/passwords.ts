import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt) as (password: string, salt: Uint8Array, size: number) => Promise<Buffer>

export async function makePasswordHash(password: string) {
  const salt = randomBytes(16)
  return { salt, hash: await derive(password, salt, 64) }
}

export async function matchesPassword(password: string, salt?: Uint8Array, expected?: Uint8Array) {
  const hash = await derive(password, salt ?? Buffer.alloc(16), 64)
  return !!expected && expected.length === hash.length && timingSafeEqual(hash, expected)
}

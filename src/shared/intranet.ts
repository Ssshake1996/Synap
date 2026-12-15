import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
export function internal(ip: string) {
  if (isIP(ip) === 4) return /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|127\.0\.0\.1$)/.test(ip)
  return isIP(ip) === 6 && /^(?:::1$|f[cd][\da-f]{2}:)/i.test(ip)
}
export async function intranet(root: string) {
  const hostname = new URL(root).hostname.replace(/^\[|\]$/g, '')
  const ips = isIP(hostname) ? [hostname] : (await lookup(hostname, { all: true })).map((a) => a.address)
  if (!ips.length || !ips.every(internal)) throw Error('an internal address is required')
}

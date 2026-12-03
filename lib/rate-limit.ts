import "server-only"

const WINDOW_MS = 15 * 60 * 1000
const MAX_HITS = 8
const hits = new Map<string, number[]>()

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim()
    if (first) return first
  }
  return request.headers.get("x-real-ip") || "unknown"
}

export function rateLimit(ip: string): { ok: boolean; retryAfterSec: number } {
  const now = Date.now()
  const recent = (hits.get(ip) || []).filter((stamp) => now - stamp < WINDOW_MS)
  if (recent.length >= MAX_HITS) {
    const retryAfterSec = Math.max(1, Math.ceil((recent[0] + WINDOW_MS - now) / 1000))
    hits.set(ip, recent)
    return { ok: false, retryAfterSec }
  }
  recent.push(now)
  hits.set(ip, recent)
  if (hits.size > 2000) {
    for (const [key, stamps] of hits) {
      const next = stamps.filter((stamp) => now - stamp < WINDOW_MS)
      if (next.length === 0) hits.delete(key)
      else hits.set(key, next)
    }
  }
  return { ok: true, retryAfterSec: 0 }
}

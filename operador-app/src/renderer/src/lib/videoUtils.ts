export function toFileUrl(p: string): string {
  return 'file:///' + p.replace(/\\/g, '/').split('/')
    .map((s, i) => i === 0 && /^[A-Za-z]:$/.test(s) ? s : encodeURIComponent(s))
    .join('/')
}

export function fmt(secs: number): string {
  const m = Math.floor(Math.abs(secs) / 60).toString().padStart(2, '0')
  const s = (Math.abs(secs) % 60).toFixed(1).padStart(4, '0')
  return `${m}:${s}`
}

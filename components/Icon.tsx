import type { CSSProperties } from 'react'

const paths = {
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  moon: 'M20.7 13.1A8.8 8.8 0 0 1 10.9 3.3a8.8 8.8 0 1 0 9.8 9.8Z',
  search: 'M20 20l-4.7-4.7M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z',
  left: 'm14 6-6 6 6 6',
  right: 'm10 6 6 6-6 6',
  down: 'm7 10 5 5 5-5',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  external:
    'M13 4h7v7m0-7L10 14m-1-8H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4',
  close: 'm6 6 12 12M18 6 6 18',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  cross: 'M12 3v4m0 10v4M3 12h4m10 0h4m-4-1a5 5 0 1 1-1-2',
  scan: 'M4 9V5a1 1 0 0 1 1-1h4m6 0h4a1 1 0 0 1 1 1v4m0 6v4a1 1 0 0 1-1 1h-4m-6 0H5a1 1 0 0 1-1-1v-4m4-3h8',
  history: 'M4 10a8 8 0 1 1 1 7M4 5v5h5m3-3v5l3 2',
  rotate: 'M19 8a8 8 0 1 0 1 7m-1-12v5h-5',
  lens: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  key: 'M14 4a6 6 0 0 1 5 9 6 6 0 0 1-7 2l-2 2H7v3H3v-4l6-6a6 6 0 0 1 5-6Zm2 4h.01',
  check: 'm4 12 5 5L21 5',
  person:
    'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm-12 13v-2a7 7 0 0 1 7-5h2a7 7 0 0 1 7 5v2',
  sliders: 'M4 7h6m4 0h6M4 17h10m4 0h2m-10-13v6m4 4v6',
  pulse: 'M2 12h5l3-7 4 14 3-7h5',
  link: 'm9 15 6-6m-3-2 2-2a4 4 0 0 1 6 6l-3 3m-10-4-3 3a4 4 0 0 0 6 6l3-3',
  book: 'M5 4h14v17l-7-4-7 4V4Z',
  library: 'M3 5v14m5-16v16m4-14 4-1 5 14-4 1-5-14Z',
  layers: 'm2 8 10-5 10 5-10 5L2 8Zm0 5 10 5 10-5M2 17l10 5 10-5',
  logout: 'M9 4H4v16h5m5-13 5 5-5 5m-6-5h11',
  cube: 'm3 7 9-5 9 5v10l-9 5-9-5V7Zm0 0 9 5 9-5m-9 5v10',
  orbit:
    'M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-16 5c1 2 7 1 12-2 6-3 9-7 8-9-1-1-4-1-7 0',
  chevrons: 'm8 7 5 5-5 5m6-10 5 5-5 5',
  menu: 'M4 6h16M4 12h16M4 18h16',
} as const

export function Icon({
  name,
  size = 16,
  style,
}: {
  name: keyof typeof paths
  size?: number
  style?: CSSProperties
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
    >
      <path d={paths[name]} />
    </svg>
  )
}

export function Mark() {
  return (
    <svg
      className="brand-mark"
      aria-hidden="true"
      viewBox="0 0 37 37"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
    >
      <path d="M16.8 3.3c-3.9 0-6.6 3.2-7.4 6.1-3.2.9-5.2 4-4.3 7-2.5 2.4-2.6 6.5.4 8.7-.1 3.4 2.3 5.8 5.5 5.9 1.4 2.2 3.6 3.2 5.8 2.8V3.3Zm3.5 0c4 0 6.6 3.2 7.4 6.1 3.2.9 5.2 4 4.3 7 2.5 2.4 2.6 6.5-.4 8.7.1 3.4-2.3 5.8-5.5 5.9-1.4 2.2-3.6 3.2-5.8 2.8V3.3Z" />
      <path d="m9.6 10 3.8 3.9m-8 3.3 4.3 1.2 2.1 3.1m-.8 9.3 2.1-4.8m15.1-16-3.8 3.9m8 3.3-4.3 1.2-2.1 3.1m.8 9.3-2.1-4.8" />
    </svg>
  )
}

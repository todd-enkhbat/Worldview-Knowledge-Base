import { memo, useEffect, useRef } from 'react'
import type { Landscape } from './horizonScene.ts'

// Reserve the whole illustration before Three loads. The print also works on
// devices without WebGL, during context recovery, and when printing the page.
export const Horizon = memo(function Horizon({ dark, saved }: { dark: boolean; saved: string | null }) {
  const host = useRef<HTMLSpanElement>(null)
  const scene = useRef<Landscape | null>(null)
  const night = useRef(dark)
  const lastSave = useRef(saved)
  useEffect(() => {
    night.current = dark
    scene.current?.setNight(dark)
  }, [dark])
  useEffect(() => {
    if (saved && saved !== lastSave.current) scene.current?.celebrate()
    lastSave.current = saved
  }, [saved])
  useEffect(() => {
    const el = host.current
    if (!el || !window.IntersectionObserver || !window.WebGL2RenderingContext || !window.ResizeObserver) return
    let visible = false, loading = false, disposed = false
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (scene.current) scene.current.setVisible(visible)
      else if (visible && !loading) {
        loading = true
        void import('./horizonScene.ts').then(({ createLandscape }) => {
          if (disposed) return
          const canvas = document.createElement('canvas')
          scene.current = createLandscape(canvas, night.current, visible)
          el.prepend(canvas)
        }).catch(() => { /* The static illustration is already in place. */ })
      }
    })
    observer.observe(el)
    return () => {
      disposed = true
      observer.disconnect()
      scene.current?.dispose()
      scene.current = null
    }
  }, [])

  return <span ref={host} className="wv-horizon" aria-hidden="true">
    <svg viewBox="0 0 480 144" fill="none" focusable="false">
      <circle cx="291" cy="65" r="33" fill={dark ? '#d2f4ff' : '#ffb653'} />
      <circle cx="291" cy="65" r="43" stroke="currentColor" opacity=".35" />
      <path d="M0 110 99 79 184 48 225 69 252 65 305 94 381 52 411 60 480 40V144H0Z" fill="currentColor" opacity=".26" />
      <path d="M0 99Q96 26 207 87T403 84L480 63V144H0Z" fill="currentColor" opacity=".65" />
      {Array.from({ length: 13 }, (_, i) => <path key={i} stroke="currentColor"
        d={`M0 ${94+i*4} Q92 ${31+i*4} 212 ${88+i*4} T400 ${90+i*4} L480 ${42+i*4}`} />)}
    </svg>
  </span>
})

'use client'

import { usePathname } from 'next/navigation'
import { type CSSProperties, type RefObject, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Box, Engine } from './engine.ts'
import { type Anchor, getScene, labels, onScene, quiet, type SceneState, setScene } from './store.ts'

// What each page opens with, so the first picture is already the right one.
const opening: Partial<Record<string, SceneState['view']>> = {
  '/tickets': 'records',
  '/roster': 'city',
  '/how-it-works': 'tower',
}

// Software renderers would drop to a few frames a second, so they get the pictures instead.
function capable(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', {
    antialias: true,
    powerPreference: 'high-performance',
    failIfMajorPerformanceCaveat: true,
  })
  if (!gl) return null
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
  return /swiftshader|llvmpipe|software|basic render/i.test(name) ? null : gl
}

/** The building at night. It sits behind every page, and pages only tell it where to look. */
export function Scene() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [live, setLive] = useState(false)
  const path = usePathname()
  const view = useSyncExternalStore(
    onScene,
    () => getScene().view,
    () => opening[path] ?? 'front',
  )
  // The server can't know the theme, so the stylesheet picks the first poster.
  const day = useSyncExternalStore(
    onScene,
    () => getScene().tod > 0.5,
    () => undefined,
  )
  const poster = view === 'road' ? 'city' : view === 'front' && path !== '/' ? 'yard' : view
  useEngine(canvas, setLive)
  // The picture stays under the canvas until the canvas has faded in.
  const [covered, setCovered] = useState(true)
  useEffect(() => {
    if (!live) return setCovered(true)
    const timer = setTimeout(() => setCovered(false), 900)
    return () => clearTimeout(timer)
  }, [live])

  return (
    <div className="scene" aria-hidden="true" data-live={live} data-day={day}>
      {covered && (
        <div
          className="poster"
          data-view={poster}
          style={
            {
              '--night': `url(/scene/${poster}-night.webp)`,
              '--day': `url(/scene/${poster}-day.webp)`,
            } as CSSProperties
          }
        />
      )}
      <canvas ref={canvas} />
    </div>
  )
}

function useEngine(canvas: RefObject<HTMLCanvasElement | null>, setLive: (on: boolean) => void) {
  useEffect(() => {
    const el = canvas.current!
    let engine: Engine | undefined
    let frame = 0
    let gone = false
    let stage: HTMLElement | null = null
    let last = 0
    let settled = 0
    let slow = 0
    let crawl = 0
    let dpr = Math.min(window.devicePixelRatio || 1, 1.75)
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let shown: SceneState | undefined

    const size = () => engine?.resize(el.clientWidth, el.clientHeight, dpr)
    const point = (e: PointerEvent) => {
      if (e.pointerType === 'mouse')
        engine?.look((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1)
    }
    function measure(): Box {
      if (!stage?.isConnected) stage = document.querySelector<HTMLElement>('[data-stage]')
      if (!stage) return [0, 0, 1, 1]
      const r = stage.getBoundingClientRect()
      const w = el.clientWidth
      const h = el.clientHeight
      const inside = (x: number) => Math.min(1, Math.max(0, x))
      const box: Box = [inside(r.left / w), inside(r.top / h), inside(r.right / w), inside(r.bottom / h)]
      return box[2] - box[0] > 0.1 && box[3] - box[1] > 0.1 ? box : [0, 0, 1, 0.5]
    }
    function tick(now: number) {
      frame = requestAnimationFrame(tick)
      const gap = now - last
      // Fast displays are held near 60 frames a second, and a resting picture to half of that.
      if (gap < (settled > 90 ? 30 : 12)) return
      last = now
      const state = getScene()
      const box = measure()
      engine!.fit(state.view === 'city' ? roomy(box) : box)
      const jump = !shown || (reduced.matches && state !== shown)
      shown = state
      settled = engine!.draw(state, Math.min(gap, 100) / 1000, jump) ? 0 : settled + 1
      for (const [name, label] of labels) place(name, label, box)
      // Step the resolution down when the graphics chip cannot keep up.
      if (gap > 24 && gap < 200 && settled < 90) slow++
      else if (slow > 0) slow -= 0.25
      if (slow > 40 && dpr > 0.6) {
        slow = 0
        dpr *= 0.78
        size()
      }
      // Five seconds below 12 frames a second: the still pictures serve better, and calls keep their pace.
      crawl = gap > 80 ? crawl + Math.min(gap, 1000) : 0
      if (crawl > 5000) stills()
    }
    function stills() {
      cancelAnimationFrame(frame)
      for (const label of labels.values()) label.dataset.on = 'false'
      setLive(false)
    }
    /** From above, only the houses and the names over them must clear the heading. The city may run on under the words. */
    function roomy([left, top, right, bottom]: Box): Box {
      const tall = Math.max(bottom - top, 0.3)
      const mid = Math.max((top + bottom) / 2, top + 96 / el.clientHeight + tall * 0.325)
      return [left, mid - tall / 2, right, mid + tall / 2]
    }
    function place(name: Anchor, label: HTMLElement, [, top, right, bottom]: Box) {
      const at = engine!.locate(name)
      const end = right * el.clientWidth
      const h = el.clientHeight
      // While the camera flies, or when the view is low, a name could cross the heading, the sheet or the subtitles.
      label.dataset.on = String(!!at && at[1] - 84 > top * h && at[1] - 20 < bottom * h && at[0] < end)
      if (!at) return
      label.style.transform = `translate3d(${at[0].toFixed(1)}px,${at[1].toFixed(1)}px,0)`
      // Near an edge the name slides sideways to stay readable, while its stem still points at the house.
      const rest = end - at[0]
      label.style.setProperty('--min', at[0] < 90 ? (8 - at[0]).toFixed() + 'px' : '')
      label.style.setProperty('--max', rest < 90 ? `calc(${(rest - 8).toFixed()}px - 100%)` : '')
    }
    async function boot() {
      const gl = capable(el)
      if (!gl) return
      const face = '"Atkinson Hyperlegible Next Variable"'
      const [{ createEngine }] = await Promise.all([
        import('./engine.ts'),
        // The painted signs are drawn with the page font.
        document.fonts.load(`800 40px ${face}`, 'HARBORVIEW').catch(() => {}),
      ])
      if (gone) return
      const built = await createEngine(el, gl)
      if (gone) return built.dispose()
      engine = built
      engine.calm(reduced.matches)
      size()
      new ResizeObserver(size).observe(el)
      frame = requestAnimationFrame((now) => {
        last = now - 16
        tick(now)
        setLive(true)
      })
    }
    // Text and posters come first. The scene starts once the page has settled.
    const wait = window.setTimeout(() => void boot().catch(() => setLive(false)), 120)
    const calm = () => engine?.calm(reduced.matches)
    const lost = (e: Event) => {
      e.preventDefault()
      stills()
    }
    window.addEventListener('pointermove', point, { passive: true })
    reduced.addEventListener('change', calm)
    el.addEventListener('webglcontextlost', lost)
    return () => {
      gone = true
      clearTimeout(wait)
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', point)
      reduced.removeEventListener('change', calm)
      el.removeEventListener('webglcontextlost', lost)
    }
  }, [canvas, setLive])
}

/** Points the scene at something for as long as the calling page is open. */
export function useScene(want: Partial<SceneState>) {
  const key = JSON.stringify(want)
  useEffect(() => setScene({ ...quiet, ...(JSON.parse(key) as Partial<SceneState>) }), [key])
}

/** Registers an element that should follow a point in the scene. */
export const follow = (name: Anchor) => (el: HTMLElement | null) => {
  if (!el) return
  labels.set(name, el)
  return () => void labels.delete(name)
}

'use client'

// GlassLens — the sliding glass lens of a segmented control / tab bar. Bring your own
// options (Radix Tabs, a radiogroup, anything) and put the lens first in the container:
//
//   <div role="radiogroup" data-glass-host className="relative isolate …">
//     <GlassLens value={value} />
//     {options.map(o => (
//       <button role="radio" aria-checked={o === value} …>
//         {o === value && <span data-glass-highlight className="absolute inset-0 rounded-full bg-white" />}
//         <span className="relative z-20">{o}</span>
//       </button>
//     ))}
//   </div>
//
// Contract: options carry role="radio" or role="tab"; the selected option contains the
// flat highlight element marked `data-glass-highlight`. Its background colour is the
// lens colour and its corners are the lens's corners: `rounded-full` travels as a pill,
// `rounded-lg` as a rounded rectangle, and the corners grow with the lens as it swells.
// When the selection changes the lens leaves the old highlight, swells into clear glass
// that bends and magnifies the options it passes, then settles into the flat highlight
// again. A label reads in the selected colour wherever the lens covers it and in its own
// colour everywhere else: the colour is cut to the lens's shape, it does not fade. (Under
// clear glass that holds only where the selected colour reads on the track at least as well
// as the label's own; a dark label on a white pill over a dark track keeps its own.) Press and hold opens the glass where the press lands: on the selected option the
// lens opens in place; on another, glass grows out of the press while the highlight fades,
// and settles there when the press is let go (a quick click still travels). Drag it and
// release to select. While the lens is visible the container carries:
//   data-glass-moving     — hide the flat highlight:  [[data-glass-moving]_&]:opacity-0
//   data-glass-traveling  — paint the selected label as unselected, so it reads under clear glass
// Without WebGL2 or with reduced motion the highlight simply jumps. COPY VERBATIM. MIT.

import { useLayoutEffect, useRef } from 'react'

import { drawAround } from './dom-snapshot'
import { GlassStyles } from './glass-layer'
import { SPRINGS, clamp, getGlassEngine, lerp, stepSpring, surfaceColorOf, type GlassView, type Rgb, type Spring } from './engine'

/** One option is designed 80 units tall; the optics are scaled to the slider's 120-unit lens. */
const OPTION_UNITS = 80
const OPTICS = (OPTION_UNITS * 1.35) / 120
/** The lens swells while it travels: width +12 %, height +35 %. */
const TRAVEL_W = 0.12
const TRAVEL_H = 0.35
/** Upstream option previews only. On YarnPilot a stationary press is always a tap. */
const HOLD = 100
/** The click that chooses comes right after the press is let go: this long (ms) without one, and the glass that appeared goes out. */
const GRACE = 80

/** An option's centre and size; `r` = its corner radius in px, null for a pill. */
type Box = { x: number; y: number; w: number; h: number; r: number | null }

/** The corner radius of `el` in px (`rounded-lg`, `50%`) on a w × h box. */
function cornerOf(el: Element, w: number, h: number) {
  const v = getComputedStyle(el).borderTopLeftRadius
  return v.endsWith('%') ? (Math.min(w, h) * parseFloat(v)) / 100 : parseFloat(v) || 0
}

const svgCache = new WeakMap<Element, Map<string, HTMLImageElement>>()

function drawSvg(ctx: CanvasRenderingContext2D, el: SVGSVGElement, color: string, x: number, y: number, w: number, h: number, redraw: () => void) {
  let byColor = svgCache.get(el)
  if (!byColor) svgCache.set(el, (byColor = new Map()))
  let img = byColor.get(color)
  if (!img) {
    const clone = el.cloneNode(true) as SVGSVGElement
    clone.removeAttribute('class')
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(w))
    clone.setAttribute('height', String(h))
    clone.style.color = color
    img = new Image()
    img.onload = redraw
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`
    byColor.set(color, img)
  }
  if (img.complete && img.naturalWidth) ctx.drawImage(img, x, y, w, h)
}

const visible = (c: string) => !!c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c) && !/\/\s*0\)$/.test(c)

/**
 * Paints the container into `back` (everything beneath the lens) and the labels into `front` in
 * the selected colour. `through` is the colour a label has beneath the clear lens.
 */
function paintOptions(
  back: CanvasRenderingContext2D,
  front: CanvasRenderingContext2D,
  root: HTMLElement,
  selectedColor: string,
  through: (own: string) => string,
  redraw: () => void,
) {
  const o = root.getBoundingClientRect()
  let lang: string | undefined
  try {
    lang = Intl.getCanonicalLocales(document.documentElement.lang)[0]
  } catch {
    // Not a language tag: the default locale's rules apply.
  }
  const walk = (el: Element) => {
    if (el instanceof HTMLCanvasElement || el.hasAttribute('data-glass-highlight')) return
    const st = getComputedStyle(el)
    if (st.display === 'none' || st.visibility === 'hidden') return
    const r = el.getBoundingClientRect()
    const x = r.left - o.left
    const y = r.top - o.top
    if (el instanceof SVGSVGElement) {
      if (r.width < 1 || r.height < 1) return
      drawSvg(back, el, through(st.color), x, y, r.width, r.height, redraw)
      drawSvg(front, el, selectedColor, x, y, r.width, r.height, redraw)
      return
    }
    if (st.display !== 'contents' && r.width > 1 && r.height > 1) {
      const radius = Math.min(parseFloat(st.borderTopLeftRadius) || 0, r.width / 2, r.height / 2)
      if (visible(st.backgroundColor)) {
        back.beginPath()
        back.roundRect(x, y, r.width, r.height, radius)
        back.fillStyle = st.backgroundColor
        back.fill()
      }
      const bw = parseFloat(st.borderTopWidth) || 0
      if (bw > 0 && st.borderTopStyle !== 'none' && visible(st.borderTopColor)) {
        back.beginPath()
        back.roundRect(x + bw / 2, y + bw / 2, r.width - bw, r.height - bw, Math.max(0, radius - bw / 2))
        back.lineWidth = bw
        back.strokeStyle = st.borderTopColor
        back.stroke()
      }
    }
    for (const n of el.childNodes) {
      if (n instanceof Element) walk(n)
      else if (n.nodeType === Node.TEXT_NODE && n.textContent?.trim()) {
        const range = document.createRange()
        range.selectNodeContents(n)
        const m = range.getBoundingClientRect()
        if (m.width < 1) continue
        // Labels are drawn as the page shows them (`uppercase` tabs).
        const raw = n.textContent.trim()
        const text = st.textTransform === 'uppercase' ? raw.toLocaleUpperCase(lang) : st.textTransform === 'lowercase' ? raw.toLocaleLowerCase(lang) : raw
        for (const [ctx, color] of [
          [back, through(st.color)],
          [front, selectedColor],
        ] as const) {
          ctx.font = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`
          ctx.letterSpacing = st.letterSpacing === 'normal' ? '0px' : st.letterSpacing
          ctx.textAlign = 'left'
          ctx.textBaseline = 'alphabetic'
          const mt = ctx.measureText(text)
          ctx.fillStyle = color
          ctx.fillText(text, m.left - o.left, m.top - o.top + (m.height - mt.fontBoundingBoxAscent - mt.fontBoundingBoxDescent) / 2 + mt.fontBoundingBoxAscent)
        }
      }
    }
  }
  walk(root)
}

export type GlassLensProps = {
  /** The selected value (any change slides the lens). `null` = nothing selected. */
  value: string | number | null
  /** Drag axis. Omit to follow `aria-orientation` / `data-orientation` on the container, or the options' layout. */
  orientation?: 'horizontal' | 'vertical'
  disabled?: boolean
  /** Render the lens between a glass track and its live DOM labels. */
  paintTrack?: (ctx: CanvasRenderingContext2D, root: HTMLElement) => void
}

export function GlassLens({ value, orientation, disabled = false, paintTrack }: GlassLensProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const syncRef = useRef<((slide: boolean) => void) | null>(null)

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const root = canvas?.parentElement
    const ctx = canvas?.getContext('2d')
    const engine = disabled ? null : getGlassEngine()
    if (!canvas || !root || !ctx || !engine) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const slideSpring = paintTrack ? { omega: 24, zeta: 0.87 } : SPRINGS.slide
    const pressSpring = paintTrack ? { omega: 35, zeta: 0.81 } : SPRINGS.press
    const dragSpring = paintTrack ? { omega: 82, zeta: 0.91 } : SPRINGS.drag

    let target: Box | null = null
    let active = false
    let vertical = false
    let pressed = false
    /** The one pointer a press follows: a second finger on the options changes nothing. */
    let finger = -1
    /** Whether the selection last changed by a key (an arrow): the lens is there at once then, as a key is pressed often. */
    let byKey = false
    /** Drag coordinates along the container; after `appear()`, the cross-axis coordinate stays where the press landed. */
    let dragX: number | null = null
    let dragY: number | null = null
    /** Glass that appeared under a press on another option, apart from the selection: nothing is chosen yet. */
    let apart = false
    /** That glass going out again: the press ended and chose nothing. */
    let leaving = false
    let holdTimer = 0
    let graceTimer = 0
    /** The selected highlight, faded out while the glass is apart from it. */
    let fade: Animation | null = null
    let color: Rgb = [0, 0, 0]
    let surface: Rgb = [1, 1, 1]
    let selectedColor = 'white'
    /** The track the options sit on, as the clear lens shows it. */
    let track: Rgb = [1, 1, 1]
    const luminance = (c: readonly number[]) => {
      const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    /** How well a colour reads on the track: its contrast with it, 1 to 21. */
    const reads = (css: string) => {
      const c = engine.resolveColor(css)
      const a = luminance([0, 1, 2].map((i) => lerp(track[i], c[i], c[3])))
      const b = luminance(track)
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    }
    // Beneath the clear lens a label takes the selected colour too, so the colour changes at the
    // lens's edge. Not where the label would be lost on the track: there it keeps its own.
    const through = (own: string) => (reads(selectedColor) >= reads(own) ? selectedColor : own)
    const mx: Spring = { x: 0, v: 0 }
    const my: Spring = { x: 0, v: 0 }
    const mw: Spring = { x: 0, v: 0 }
    const mh: Spring = { x: 0, v: 0 }
    /** Corner radius (px) of a rounded-rectangle lens; it travels with the size. */
    const mr: Spring = { x: 0, v: 0 }
    const press: Spring = { x: 0, v: 0 }
    /** The size of glass that appears apart from the selection: it grows out of the press, 0 to 1. */
    const bud: Spring = { x: 1, v: 0 }
    const place = (b: Box) => {
      mx.x = b.x
      my.x = b.y
      mw.x = b.w
      mh.x = b.h
      mr.x = b.r ?? Math.min(b.w, b.h) / 2
      mx.v = my.v = mw.v = mh.v = mr.v = 0
    }
    const options = () => {
      const a = root.getBoundingClientRect()
      return [...root.querySelectorAll<HTMLElement>('[role="radio"], [role="tab"], button[aria-current]')].map((el) => {
        const b = el.getBoundingClientRect()
        return { el, x: b.left - a.left + b.width / 2, y: b.top - a.top + b.height / 2, w: b.width, h: b.height }
      })
    }
    // The track cannot resize mid-drag: the observer below cancels that gesture.
    let dragOptions: ReturnType<typeof options> | null = null
    const isColumn = (list: ReturnType<typeof options>) =>
      list.length >= 2 &&
      Math.min(...list.map((o) => o.x + o.w / 2)) > Math.max(...list.map((o) => o.x - o.w / 2)) &&
      Math.max(...list.map((o) => o.y)) - Math.min(...list.map((o) => o.y)) > 0.5
    const syncOrientation = () => {
      if (orientation === 'vertical' || orientation === 'horizontal') vertical = orientation === 'vertical'
      else {
        const attr = root.getAttribute('aria-orientation') ?? root.getAttribute('data-orientation')
        vertical = attr === 'vertical' || attr === 'horizontal' ? attr === 'vertical' : isColumn(options())
      }
      root.style.touchAction = vertical ? 'pan-x pinch-zoom' : 'pan-y pinch-zoom'
    }
    const clampGoal = (x: number, y: number, all: ReturnType<typeof options>, near: ReturnType<typeof options>[number], r: number | null): Box => {
      if (vertical) {
        const ys = all.map((o) => o.y)
        return { x: near.x, y: clamp(y, Math.min(...ys), Math.max(...ys)), w: near.w, h: near.h, r }
      }
      const xs = all.map((o) => o.x)
      return { x: clamp(x, Math.min(...xs), Math.max(...xs)), y: near.y, w: near.w, h: near.h, r }
    }
    const nearest = (x: number, y: number, list = options()) => {
      const col = vertical && isColumn(list)
      let best: ReturnType<typeof options>[number] | null = null
      let d = Infinity
      for (const o of list) {
        const dd = vertical
          ? Math.abs(o.y - y) + (col ? 0 : Math.max(0, Math.abs(o.x - x) - o.w / 2) * 4)
          : Math.abs(o.x - x) + Math.abs(o.y - y) * 4
        if (dd < d) {
          d = dd
          best = o
        }
      }
      return best
    }
    // YarnPilot keeps the labels in the DOM and the track itself is still.
    // Render an open lens once, then move that texture with the spring. Only
    // the shape lags the pointer. The centre follows a drag 1:1.
    let texture: Box | null = null
    const strain: Spring = { x: 0, v: 0 }
    const transform = (texture: Box) => {
      const p = clamp(press.x, -0.12, 1.15)
      const s = clamp(bud.x, 0, 1.15)
      const stretch = 1 + clamp(strain.x) * 0.085
      const sx = s * mw.x * (1 + TRAVEL_W * p) / (texture.w * (1 + TRAVEL_W))
      const sy = s * mh.x * (1 + TRAVEL_H * p) / (texture.h * (1 + TRAVEL_H))
      return `translate3d(${mx.x - texture.x}px,${my.x - texture.y}px,0) scale(${sx * stretch},${sy / stretch})`
    }
    const composite = () => {
      if (!texture) return
      canvas.style.transform = transform(texture)
      canvas.style.opacity = '1'
    }
    // After release the destination is known. Sample the damped springs once
    // and hand transform/opacity to the compositor while React mounts the page.
    // A second click resumes at the displayed position, including its velocity.
    let flight: Animation | null = null
    let landing: Animation | null = null
    // The new button owns the solid highlight immediately. Carry it from the
    // visible position while the first texture is painted, then move the two
    // layers on the same curve so there is no flash at the destination.
    const highlight = () => root.querySelector<HTMLElement>('[data-glass-highlight]')
    const highlightTransform = (goal: Box) =>
      `translate3d(${mx.x - goal.x}px,${my.x - goal.y}px,0) scale(${mw.x / goal.w},${mh.x / goal.h})`
    const springs = [mx, my, mw, mh, press, bud, strain]
    const poses: Spring[][] = []
    const interval = 1000 / 60
    const interrupt = () => {
      if (!flight) return
      const pos = clamp(Number(flight.currentTime) / interval, 0, poses.length - 1)
      const from = poses[Math.floor(pos)]
      const to = poses[Math.ceil(pos)]
      for (const [i, spring] of springs.entries()) {
        spring.x = lerp(from[i].x, to[i].x, pos % 1)
        spring.v = lerp(from[i].v, to[i].v, pos % 1)
      }
      flight.onfinish = null
      flight.cancel()
      landing?.cancel()
      flight = landing = null
      poses.length = 0
      composite()
    }
    const glide = () => {
      if (!target || !texture || flight || pressed || apart || leaving) return
      const frames: Keyframe[] = []
      const arrival: Keyframe[] = []
      const dt = interval / 1000
      const distance = Math.abs(target.x - mx.x)
      // Let long jumps take a little longer. Preserve momentum on a second
      // tap, but bound overshoot if it reverses a fast cross-track flight.
      const reach = clamp((distance / target.w - 1) / 3)
      const spring = { omega: slideSpring.omega - 4 * reach, zeta: slideSpring.zeta }
      const steps = distance > 2 ? 22 + Math.round(5 * reach) : 13
      const speedLimit = Math.max(1, distance) * spring.omega
      mx.v = clamp(mx.v, -speedLimit, speedLimit)
      for (let i = 0; i <= steps; i++) {
        const open = Math.abs(mx.x - target.x) > target.w * 0.08
        const opacity = clamp(press.x * 1.25)
        poses.push(springs.map(s => ({ ...s })))
        frames.push({ transform: transform(texture), opacity })
        arrival.push({ transform: highlightTransform(target), opacity: 1 - opacity * 0.88 })
        stepSpring(mx, target.x, spring, dt)
        stepSpring(my, target.y, spring, dt)
        stepSpring(mw, target.w, spring, dt)
        stepSpring(mh, target.h, spring, dt)
        stepSpring(press, open ? 1 : 0, pressSpring, dt)
        stepSpring(bud, 1, pressSpring, dt)
        stepSpring(strain, 0, dragSpring, dt)
      }
      const timing = { duration: steps * interval, fill: 'both' as const }
      root.dataset.glassTraveling = ''
      const pill = highlight()
      if (pill) pill.style.transform = ''
      landing = pill?.animate(arrival, timing) ?? null
      flight = canvas.animate(frames, timing)
      flight.onfinish = () => {
        stop()
        engine.wake()
      }
    }
    const clearTexture = () => {
      if (!paintTrack) return
      interrupt()
      const pill = highlight()
      if (pill) pill.style.transform = ''
      texture = null
      strain.x = strain.v = 0
      canvas.style.transform = canvas.style.transformOrigin = ''
      canvas.style.opacity = '0'
    }
    const stop = () => {
      active = false
      clearTexture()
      wasTraveling = false
      press.x = press.v = 0
      apart = leaving = false
      bud.x = 1
      bud.v = 0
      fade?.cancel()
      fade = null
      if (target) place(target)
      delete root.dataset.glassMoving
      delete root.dataset.glassTraveling
      view.dirty = true
      if (!paintTrack) setTimeout(() => {
        const el = root.querySelector('[data-glass-highlight]')?.parentElement
        if (!active && el) selectedColor = getComputedStyle(el).color
      }, 400)
    }
    let wasTraveling = false
    const start = () => {
      if (active || !target) return
      place(target)
      active = true
      view.dirty = true
    }

    const view: GlassView = {
      canvas,
      ctx,
      dirty: false,
      visible: false,
      manual: !!paintTrack,
      choices: !paintTrack,
      step: (dt, still) => {
        if (!active || !target) return false
        if (still) {
          stop()
          return false
        }
        if (paintTrack && !pressed && !apart && !leaving) {
          // A new gesture needs its first WebGL frame before it can glide.
          glide()
          return false
        }
        let goal: Box = target
        const dragging = dragX !== null || dragY !== null
        if (dragging) {
          const all = dragOptions ?? options()
          const px = dragX ?? mx.x
          const py = dragY ?? my.x
          const near = nearest(px, py, all)
          if (near && all.length) goal = clampGoal(px, py, all, near, target.r)
        } else if (apart) goal = { x: mx.x, y: my.x, w: mw.x, h: mh.x, r: target.r } // Let go, it stays where it appeared.
        const spring = dragging ? dragSpring : slideSpring
        const follow = dragging && !!paintTrack
        const speed = Math.abs(goal.x - mx.x) / Math.max(dt, 0.001)
        const stretch = !!paintTrack && stepSpring(strain, follow ? clamp(speed / 1800) : 0, dragSpring, dt)
        if (follow) {
          mx.x = goal.x
          my.x = goal.y
          mx.v = my.v = 0
        }
        const a = !follow && stepSpring(mx, goal.x, spring, dt)
        const b = !follow && stepSpring(my, goal.y, spring, dt)
        const c = stepSpring(mw, goal.w, spring, dt)
        const d = stepSpring(mh, goal.h, spring, dt)
        const f = goal.r !== null && stepSpring(mr, goal.r, spring, dt)
        // The lens stays clear until it is within 6 % of an option's size along its axis from its target.
        const traveling = !dragging && Math.hypot(mx.x - goal.x, my.x - goal.y) > (vertical ? target.h : target.w) * 0.06
        // A lens that arrives by itself is lit softly as it lands (the engine's rule, above GLOW).
        if (!paintTrack && wasTraveling && !traveling && !pressed && !apart && !leaving) engine.light(view, { brief: true })
        wasTraveling = traveling
        // Glass apart from the selection stays clear, on its way out too.
        const open = pressed || traveling || apart
        if (!open || leaving) delete root.dataset.glassTraveling
        else if ('glassMoving' in root.dataset && !('glassTraveling' in root.dataset)) root.dataset.glassTraveling = ''
        const e = stepSpring(press, open ? 1 : 0, pressSpring, dt)
        const g = stepSpring(bud, leaving ? 0 : 1, pressSpring, dt)
        if (leaving && bud.x < 0.02) {
          stop()
          return false
        }
        const moving = a || b || c || d || e || f || g || stretch
        if (paintTrack) composite()
        // The lens has landed, and stays for as long as its light does: handed back to the flat
        // highlight sooner, the rest of the light would go out in one frame.
        if (!moving && !pressed && !apart && !engine.lit(view)) stop()
        return moving
      },
      lens: () => {
        if (!active || !target) return null
        if (flight) interrupt()
        // Glass that appears apart from the selection grows out of the press, whole and already
        // clear: the open lens, scaled about its centre.
        const s = paintTrack ? 1 : clamp(bud.x, 0, 1.15)
        if (s < 0.02) return null
        const p = paintTrack ? 1 : clamp(press.x, -0.12, 1.15)
        const pc = clamp(p)
        const frost = 1 - pc
        const padX = 16
        // Room for the larger of the lens and its target: it may travel between sizes.
        const tall = Math.max(target.h, mh.x)
        const padTop = Math.round(tall * 0.3 + 6)
        const padBottom = Math.round(tall * 1.1 + 8)
        const box = root.getBoundingClientRect()
        // The optics follow the lens's own height, so they scale as it changes size.
        const unit = (mh.x / OPTION_UNITS) * s
        const swell = 1 + TRAVEL_H * p
        const hx = (mw.x / 2) * (1 + TRAVEL_W * p) * s
        const hy = (mh.x / 2) * swell * s
        const bevel = lerp(OPTION_UNITS * 0.42, 62 * OPTICS, pc)
        const pill = target.r === null
        // The highlight's corners, growing with the glass; a pill stays a pill.
        const radius = pill ? 999 : Math.min(mr.x * swell * s, hx, hy)
        const left = paintTrack ? mx.x - mw.x / 2 - padX : -padX
        if (paintTrack) {
          texture = { x: mx.x, y: my.x, w: mw.x, h: mh.x, r: target.r }
          canvas.style.transformOrigin = `${mx.x - left}px ${padTop + my.x}px`
        }
        return {
          left,
          top: -padTop,
          width: (paintTrack ? Math.ceil(mw.x) : root.offsetWidth) + 2 * padX,
          height: root.offsetHeight + padTop + padBottom,
          unit,
          cx: mx.x - left,
          cy: padTop + my.x,
          hx,
          hy,
          radius,
          bodyX: 0,
          // Shading deeper than a square corner would meet in diagonal seams: the bevel stays
          // within the corner, and the bend keeps the depth it has on a pill.
          bevel: pill ? bevel : Math.min(bevel, (radius / unit) * 1.2),
          band: pill ? undefined : bevel * 0.35,
          shadow: 0.12 * lerp(0.55, 1, pc),
          shadowSoftness: 34 * OPTICS * lerp(0.6, 1, pc),
          shadowOffset: 22 * OPTICS * lerp(0.5, 1, pc),
          strength: pc,
          color,
          surface,
          edgeClear: 0,
          refraction: {
            paint: paintTrack ? (back) => {
              back.translate(-left, padTop)
              paintTrack(back, root)
            } : (back, front) => {
              back.translate(padX, padTop)
              front.translate(padX, padTop)
              paintOptions(back, front, root, selectedColor, through, () => {
                view.dirty = true
                engine.wake()
              })
            },
            refract: lerp(6, 37, pc) * OPTICS * lerp(0.06, 1, pc),
            magnify: 0.12 * pc,
            dispersion: 0.12 * pc,
            blurCenter: lerp(0.35, 4, frost),
            blurEdge: lerp(2.2, 4, frost),
            frost,
          },
          cursorLight: !paintTrack,
          pointerLight: !paintTrack,
          // What the lens's rim mirrors while it travels (clear): the page around the options.
          reflection: paintTrack ? undefined : {
            height: tall,
            paint: (around, reach) => {
              drawAround(around, document.body, { left: box.left - padX, top: box.top - padTop, width: root.offsetWidth + 2 * padX, height: root.offsetHeight + padTop + padBottom }, reach, {
                skip: (el) => el === canvas || el.hasAttribute('data-glass-skip'),
                onStale: () => {
                  view.dirty = true
                  engine.wake()
                },
              })
            },
          },
          screenX: box.left + mx.x,
          screenY: box.top + my.x,
        }
      },
      // The flat highlight hides only once the lens has drawn its first frame.
      drawn: () => {
        if (!active) return
        if (!('glassMoving' in root.dataset)) {
          root.dataset.glassMoving = ''
          root.dataset.glassTraveling = ''
        }
        if (paintTrack) {
          composite()
          glide()
        }
      },
      lost: () => {
        clearTimeout(holdTimer)
        clearTimeout(graceTimer)
        pressed = false
        finger = -1
        dragX = dragY = null
        stop()
      },
    }

    // In a fixed pill track only the selection changes on navigation. Reuse
    // its button centres so mounting an unrelated page does not force layout.
    let cached: { palette: string; options: ReturnType<typeof options> } | null = null
    const measure = (): Box | null => {
      const hl = root.querySelector<HTMLElement>('[data-glass-highlight]')
      const el = hl?.parentElement
      if (!hl || !el) return null
      const palette = document.body.className + document.documentElement.lang
      if (cached?.palette === palette) {
        const option = cached.options.find(o => o.el === el)
        if (option) return { x: option.x, y: option.y, w: option.w, h: option.h, r: null }
      }
      const a = root.getBoundingClientRect()
      const b = el.getBoundingClientRect()
      if (b.width < 2 || b.height < 2) return null
      const c = engine.resolveColor(getComputedStyle(hl).backgroundColor)
      color = [c[0], c[1], c[2]]
      const s = engine.resolveColor(surfaceColorOf(root.parentElement))
      surface = [s[0], s[1], s[2]]
      const t = engine.resolveColor(getComputedStyle(root).backgroundColor)
      track = [lerp(s[0], t[0], t[3]), lerp(s[1], t[1], t[3]), lerp(s[2], t[2], t[3])]
      const st = getComputedStyle(el)
      if (!active) selectedColor = st.color
      // The corners the highlight shows: its own, or its option's when the option clips it.
      let r = cornerOf(hl, b.width, b.height)
      if (st.overflowX !== 'visible' || st.overflowY !== 'visible') r = Math.max(r, cornerOf(el, b.width, b.height))
      const w = b.width
      const h = b.height
      const radius = r >= Math.min(w, h) / 2 - 0.5 ? null : r
      if (paintTrack && radius === null) cached = { palette, options: options() }
      return { x: b.left - a.left + w / 2, y: b.top - a.top + h / 2, w, h, r: radius }
    }
    const sync = (slide: boolean) => {
      const keepColor = selectedColor
      const old = target
      const next = measure()
      const same =
        !!next &&
        !!old &&
        Math.abs(next.x - old.x) < 0.5 &&
        Math.abs(next.y - old.y) < 0.5 &&
        Math.abs(next.w - old.w) < 0.5 &&
        Math.abs(next.h - old.h) < 0.5 &&
        next.r === old.r
      if (same) return
      interrupt()
      // Glass that appeared under the press is the selection's lens from here on: it settles.
      if (apart) {
        apart = leaving = false
        clearTimeout(graceTimer)
        fade?.cancel()
        fade = null
      }
      if (!slide || (byKey && !paintTrack) || !next || !old || !view.visible || reduced.matches) {
        target = next
        if (active && !pressed) stop()
        return
      }
      selectedColor = keepColor
      start()
      target = next
      if (paintTrack && !pressed) {
        const pill = highlight()
        if (pill) pill.style.transform = highlightTransform(next)
        if (texture) glide()
      }
      engine.wake()
    }
    syncRef.current = sync
    sync(false)

    // Keep native clicks for taps. Capture a drag only after the threshold.
    let downX = 0
    let downY = 0
    let moved = false
    let pendingOption: HTMLElement | null = null
    // Glass appears under a press held on another option: it grows out of the press, already
    // clear, while the selected highlight fades. Nothing is chosen until the press is let go.
    const appear = () => {
      holdTimer = 0
      if (!pressed || active || !target || !view.visible) return
      const all = dragOptions ?? options()
      if (!all.length) return
      const x = dragX ?? downX
      const y = dragY ?? downY
      const near = nearest(x, y, all)
      if (!near) return
      place(clampGoal(x, y, all, near, target.r))
      bud.x = bud.v = 0
      press.x = 1
      press.v = 0
      apart = active = true
      view.dirty = true
      dragX = x
      dragY = y
      // 140 ms: the highlight is gone, and on the way out back, before the glass has grown or gone.
      const hl = root.querySelector('[data-glass-highlight]')
      fade = hl?.animate([{ opacity: getComputedStyle(hl).opacity }, { opacity: 0 }], { duration: 140, easing: 'ease-out', fill: 'both' }) ?? null
      engine.wake()
    }
    // The press chose nothing: the glass goes back into the point it grew from, and the highlight returns.
    const leave = () => {
      graceTimer = 0
      if (!apart || pressed) return
      leaving = true
      fade?.reverse()
      engine.wake()
    }
    let suppressClick = false
    const onClick = (e: MouseEvent) => {
      // A touch release can generate another click on the original button.
      // Keyboard activation and the explicit drop below have detail === 0.
      if (suppressClick && e.detail) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    const detach = () => {
      dragOptions = null
      pendingOption = null
      const id = finger
      finger = -1
      pressed = false
      clearTimeout(holdTimer)
      holdTimer = 0
      removeEventListener('pointermove', onMove)
      removeEventListener('pointerup', onUp)
      removeEventListener('pointercancel', onUp)
      if (id !== -1 && root.hasPointerCapture(id)) root.releasePointerCapture(id)
    }
    const cancel = () => {
      if (finger !== -1) suppressClick = true
      detach()
      clearTimeout(graceTimer)
      dragX = dragY = null
      if (active) {
        stop()
        engine.wake()
      }
    }
    const onLostCapture = (e: PointerEvent) => {
      if (e.target === root && e.pointerId === finger) cancel()
    }
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== finger) return
      const box = root.getBoundingClientRect()
      const x = e.clientX - box.left
      const y = e.clientY - box.top
      if (!moved) {
        if (Math.abs(vertical ? y - downY : x - downX) < 6) return
        // A small wobble inside an unselected button is still a click. Only
        // take over the running slide when the pointer really starts a drag.
        if (pendingOption) {
          const origin = dragOptions?.find(o => o.el === pendingOption)
          if (origin && Math.abs(x - origin.x) < origin.w / 2) return
          pendingOption = null
          if (!reduced.matches) {
            interrupt()
            pressed = true
            start()
          }
        }
        moved = true
        if (e.isTrusted) root.setPointerCapture(e.pointerId)
      }
      if (vertical) dragY = y
      else dragX = x
      // Dragged before it was held long enough: the glass appears now.
      if (holdTimer) {
        clearTimeout(holdTimer)
        appear()
      }
      engine.wake()
    }
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== finger) return
      const box = root.getBoundingClientRect()
      if (e.type !== 'pointerup' || e.clientX < box.left || e.clientX > box.right ||
          e.clientY < box.top || e.clientY > box.bottom) {
        cancel()
        return
      }
      detach()
      if (moved) {
        suppressClick = true
        const near = nearest(e.clientX - box.left, e.clientY - box.top)
        if (near && !near.el.matches(':disabled, [aria-disabled="true"]')) {
          near.el.focus({ preventScroll: true })
          if (!near.el.querySelector('[data-glass-highlight]')) near.el.click()
          else if (apart) { cancel(); return }
        }
      }
      // Let go where it appeared: the click that follows chooses the option. A press that is
      // cancelled, or one no click follows, chooses nothing.
      if (apart) graceTimer = window.setTimeout(leave, GRACE)
      dragX = dragY = null
      engine.wake()
    }
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary || finger !== -1 || !target || !view.visible) return
      suppressClick = false
      byKey = false
      const option = e.target instanceof Element ? e.target.closest<HTMLElement>('[role="radio"], [role="tab"], button[aria-current]') : null
      if (!option) return
      clearTimeout(holdTimer)
      clearTimeout(graceTimer)
      // A new press ends glass that was on its way out.
      if (leaving) stop()
      if (!active) sync(false)
      syncOrientation()
      // A second pointerdown must not rewind a flight. Until the native click
      // commits a new value the previous lens can finish its current motion.
      pendingOption = paintTrack && (flight || !option.querySelector('[data-glass-highlight]')) ? option : null
      pressed = !pendingOption
      if (pressed) interrupt()
      finger = e.pointerId
      moved = false
      if (paintTrack) dragOptions = cached?.options ?? options()
      const bounds = root.getBoundingClientRect()
      downX = e.clientX - bounds.left
      downY = e.clientY - bounds.top
      // Only the original, text-painting lens uses hold-to-preview.
      const other = !active && !option.querySelector('[data-glass-highlight]') && !option.matches(':disabled, [aria-disabled="true"], [data-disabled]')
      if (pressed && !reduced.matches) {
        if (other) holdTimer = window.setTimeout(appear, HOLD)
        else start()
      }
      addEventListener('pointermove', onMove)
      addEventListener('pointerup', onUp)
      addEventListener('pointercancel', onUp)
      engine.wake()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return
      if (finger !== -1) cancel()
      byKey = true
    }
    const onDragStart = (e: DragEvent) => {
      if (finger !== -1) e.preventDefault()
    }
    root.addEventListener('pointerdown', onDown)
    root.addEventListener('click', onClick, true)
    root.addEventListener('lostpointercapture', onLostCapture)
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', cancel)
    reduced.addEventListener('change', cancel)
    root.addEventListener('keydown', onKey, { capture: true })
    root.addEventListener('dragstart', onDragStart)
    const touchAction = root.style.touchAction
    syncOrientation()
    const mo = new MutationObserver(() => syncOrientation())
    mo.observe(root, { attributes: true, attributeFilter: ['aria-orientation', 'data-orientation'] })
    const io = new IntersectionObserver(([entry]) => {
      view.visible = entry.isIntersecting
    })
    io.observe(root)
    const ro = new ResizeObserver(() => {
      cached = null
      syncOrientation()
      cancel()
      sync(false)
    })
    ro.observe(root)
    for (const { el } of options()) ro.observe(el)
    engine.add(view)

    return () => {
      engine.remove(view)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      io.disconnect()
      ro.disconnect()
      mo.disconnect()
      root.removeEventListener('pointerdown', onDown)
      root.removeEventListener('click', onClick, true)
      root.removeEventListener('lostpointercapture', onLostCapture)
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', cancel)
      reduced.removeEventListener('change', cancel)
      root.removeEventListener('keydown', onKey, { capture: true })
      root.removeEventListener('dragstart', onDragStart)
      detach()
      clearTimeout(graceTimer)
      fade?.cancel()
      clearTexture()
      root.style.touchAction = touchAction
      syncRef.current = null
      delete root.dataset.glassMoving
      delete root.dataset.glassTraveling
    }
  }, [disabled, orientation, paintTrack])

  useLayoutEffect(() => {
    syncRef.current?.(true)
  }, [value])

  return (
    <>
      <GlassStyles />
      <canvas
        ref={canvasRef}
        aria-hidden
        style={{ position: 'absolute', zIndex: paintTrack ? 0 : 30, maxWidth: 'none', pointerEvents: 'none', width: 0, height: 0 }}
      />
    </>
  )
}

export default GlassLens

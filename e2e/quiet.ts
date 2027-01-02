import { type BrowserContext, test as base } from '@playwright/test'

/** Playwright mutes only headless Chromium. Firefox and WebKit would play the demo through the speakers. */
export const hush = (context: BrowserContext) =>
  context.addInitScript(() => {
    const muted = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted')!
    const play = HTMLMediaElement.prototype.play
    // The page sets this again whenever its sound button or its session changes.
    Object.defineProperty(HTMLMediaElement.prototype, 'muted', {
      ...muted,
      set() {
        muted.set!.call(this, true)
      },
    })
    HTMLMediaElement.prototype.play = function () {
      this.muted = true
      return play.call(this)
    }
    AudioNode.prototype.connect = ((node: AudioNode) => node) as typeof AudioNode.prototype.connect
  })

export const test = base.extend({
  context: async ({ context }, use) => {
    await hush(context)
    await use(context)
  },
})

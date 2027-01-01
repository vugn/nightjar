import { test as base } from '@playwright/test'

// Playwright mutes only headless Chromium. Firefox and WebKit would play the demo through the speakers.
export const test = base.extend({
  context: async ({ context }, use) => {
    await context.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function () {
        this.muted = true
        return play.call(this)
      }
      AudioNode.prototype.connect = ((node: AudioNode) => node) as typeof AudioNode.prototype.connect
    })
    await use(context)
  },
})

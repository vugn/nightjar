import type { Metadata } from 'next'
import '@fontsource-variable/manrope'
import '@fontsource-variable/ibm-plex-sans'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/600.css'
import './globals.css'
import { DeskProvider } from '../components/DeskProvider.tsx'
import { AppShell } from '../components/AppShell.tsx'

export const metadata: Metadata = {
  title: 'Nightjar · After-Hours Dispatch',
  description: 'Voice-first emergency maintenance triage and dispatch workstation.',
  icons: {
    icon: '/nightjar.svg',
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script src="/theme-init.js" />
      </head>
      <body>
        <DeskProvider>
          <AppShell>{children}</AppShell>
        </DeskProvider>
      </body>
    </html>
  )
}

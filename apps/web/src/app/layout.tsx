import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import '@fontsource-variable/atkinson-hyperlegible-next/wght.css'
import '@fontsource-variable/atkinson-hyperlegible-next/wght-italic.css'
import { DeskProvider } from '../components/DeskProvider.tsx'
import { Header } from '../components/Header.tsx'
import { Scene } from '../scene/Scene.tsx'
import './globals.css'

export const metadata: Metadata = {
  metadataBase: new URL(process.env.PUBLIC_URL || 'http://127.0.0.1:3000'),
  title: 'Nightjar: Nora gets someone to show up',
  description:
    'Nora answers a building’s 2 AM calls, rings the on-call team one by one until someone commits, then tells the resident when help arrives.',
  icons: '/nightjar.svg',
}
export const viewport: Viewport = { themeColor: '#0b1626', viewportFit: 'cover' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script src="/theme-init.js" />
      </head>
      <body>
        <Scene />
        <DeskProvider>
          <Header />
          {children}
        </DeskProvider>
      </body>
    </html>
  )
}

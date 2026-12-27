import type { Metadata } from 'next'
import localFont from 'next/font/local'
import './globals.css'

// Incluida en el proyecto: ni la compilación ni quien visita dependen de Google Fonts.
const inter = localFont({
  src:     '../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
  weight:  '100 900',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'Helados Sombrilla Artesanal – Sistema de Gestión',
  description: 'Sistema ERP para distribución mayorista de helados artesanales. Sabores y tradición de Guatemala.',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="es" suppressHydrationWarning>
      <body className={inter.className}>{children}</body>
    </html>
  )
}

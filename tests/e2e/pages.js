/* Seitenliste für die E2E-Tests: alles aus der Sitemap plus die Seiten mit noindex, die bewusst nicht in der
   Sitemap stehen (Danke-/Fehlerseiten der Formulare, Suche) – getestet werden sollen sie trotzdem. */
import { readFileSync } from 'node:fs'
import path from 'node:path'

const dir = process.env.SVH_STATIC_DIR || 'dist'

export const sitemapPages = [
  ...readFileSync(path.join(dir, 'sitemap-0.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g),
].map((m) => new URL(m[1]).pathname)

export const noindexPages = ['/kontakt/danke/', '/kontakt/fehler/', '/spenden/danke/', '/suche/']

export const allPages = [...new Set([...sitemapPages, ...noindexPages])]

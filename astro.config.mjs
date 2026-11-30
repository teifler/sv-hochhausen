// @ts-check
import { mkdir, writeFile } from 'node:fs/promises'
import { defineConfig } from 'astro/config'
import sitemap from '@astrojs/sitemap'
import { legacyRedirects } from './src/data/redirects.js'
import { hosting } from './src/data/hosting.js'
import { ALTCHA_KEY_FILE, altchaKeyFile } from './src/lib/altcha.js'
import { ASSETS_HTACCESS, buildHtaccess } from './src/lib/htaccess.js'

// Öffentliche Adresse der Website (Canonical-Links, Open Graph, Sitemap).
// Hauptadresse mit www (wie die bisherige Vereinsseite); die Adresse ohne www leitet per .htaccess dorthin.
const SITE = process.env.SITE_URL || 'https://www.sportverein-hochhausen.de'

/* .htaccess für den Apache-Webspace (301-Weiterleitungen, 404-Seite, Caching, Sicherheits-Header)
   und der Schlüssel für den Spamschutz der Formulare */
function htaccess() {
  return {
    name: 'svh-htaccess',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        await writeFile(
          new URL('.htaccess', dir),
          buildHtaccess({ redirects: legacyRedirects, canonicalHost: new URL(SITE).hostname, ...hosting }),
        )
        await mkdir(new URL('_astro/', dir), { recursive: true })
        await writeFile(new URL('_astro/.htaccess', dir), ASSETS_HTACCESS)
        // Geheimer Schlüssel für den Spamschutz ALTCHA – bei jedem Build neu, nie im Repository
        await writeFile(new URL(ALTCHA_KEY_FILE, dir), altchaKeyFile(), { mode: 0o600 })
      },
    },
  }
}

export default defineConfig({
  site: SITE,
  // Rein statische Website für den Webspace; die Formulare laufen dort als PHP (public/api/*.php).
  integrations: [
    sitemap({
      filter: (page) =>
        // Seiten mit noindex (Danke/Fehler nach dem Formular, Suche) gehören nicht in die Sitemap
        !/\/(kontakt|spenden)\/(danke|fehler)|\/suche/.test(page) &&
        !Object.keys(legacyRedirects).some(
          (p) => decodeURIComponent(new URL(page).pathname).replace(/\/$/, '') === `/${p}`,
        ),
    }),
    htaccess(),
  ],
  trailingSlash: 'ignore',
  build: { format: 'directory' },
  devToolbar: { enabled: false },
})

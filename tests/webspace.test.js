/* Webspace-Ausgabe: Formular-Konfiguration (/api/config.json) und .htaccess */
import { describe, expect, it } from 'vitest'
import { contactTopics, formActions, spamCheck } from '../src/data/forms.js'
import { hosting } from '../src/data/hosting.js'
import { legacyRedirects } from '../src/data/redirects.js'
import { ALTCHA_KEY_FILE, altchaKeyFile } from '../src/lib/altcha.js'
import { formConfig } from '../src/lib/formconfig.js'
import { ASSETS_HTACCESS, buildHtaccess } from '../src/lib/htaccess.js'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

describe('formConfig (/api/config.json für die PHP-Formulare)', () => {
  const config = formConfig()

  it('hat gültige Empfänger- und Absenderadressen', () => {
    for (const key of ['mailTo', 'donationTo', 'mailFrom']) expect(config[key], key).toMatch(EMAIL_RE)
  })

  it('enthält alle Anliegen des Kontaktformulars', () => {
    expect(Object.keys(config.topics)).toEqual(contactTopics.map(([v]) => v))
    expect(config.topics.allgemein).toBeTruthy()
  })

  it('enthält die Bankverbindung für die Danke-Meldung', () => {
    if (!config.bank) return
    expect(config.bank.iban).toMatch(/^[A-Z]{2}\d{2}/)
  })

  it('Formulare zeigen auf die PHP-Endpunkte', () => {
    expect(formActions).toEqual({
      contact: '/api/contact.php',
      donation: '/api/spende.php',
      challenge: '/api/altcha.php',
    })
  })

  it('nennt die fussball.de-Teams für /api/fussballde.php', () => {
    expect(config.fussballde.teams.length).toBeGreaterThan(0)
    for (const t of config.fussballde.teams) {
      expect(t.id).toMatch(/^[a-z0-9-]+$/)
      expect(t.teamId).toMatch(/^[A-Z0-9]{20,40}$/)
    }
  })

  it('enthält das Wort für den Spamschutz ohne JavaScript', () => {
    expect(config.spamWord).toBe(spamCheck.word)
    expect(spamCheck.word).toMatch(/^\S{4,30}$/)
  })
})

describe('ALTCHA-Schlüssel (dist/api/_altcha-key.php)', () => {
  it('ist bei jedem Build ein anderer, zufälliger 256-Bit-Schlüssel', () => {
    const key = (file) => file.match(/return '([0-9a-f]+)';/)?.[1]
    const a = key(altchaKeyFile())
    const b = key(altchaKeyFile())
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(b).toMatch(/^[0-9a-f]{64}$/)
    expect(a).not.toBe(b)
  })

  it('ist eine PHP-Datei, die nichts ausgibt, und per .htaccess gesperrt', () => {
    const file = altchaKeyFile('ab'.repeat(32))
    expect(file.startsWith('<?php\n')).toBe(true)
    expect(file).toContain(`return '${'ab'.repeat(32)}';`)
    expect(file).not.toMatch(/echo|print|\?>/)
    expect(ALTCHA_KEY_FILE).toMatch(/^api\/_[^/]+\.php$/)
    const pattern = buildHtaccess().match(/<FilesMatch "([^"]+)">/)[1]
    expect(new RegExp(pattern).test(ALTCHA_KEY_FILE.split('/').pop())).toBe(true)
  })

  it('lehnt ungültige Schlüssel ab', () => {
    expect(() => altchaKeyFile("x'; echo 1; //")).toThrow()
    expect(() => altchaKeyFile('ab')).toThrow()
  })
})

describe('buildHtaccess', () => {
  const ht = buildHtaccess({ redirects: legacyRedirects })

  it('leitet alte Adressen per 301 weiter – mit und ohne Schrägstrich, Anker bleiben erhalten', () => {
    expect(ht).toContain('RewriteRule ^der-verein/?$ /verein/ [R=301,L,NE]')
    expect(ht).toContain('RewriteRule ^der-verein/vorstand/?$ /verein/#vorstand [R=301,L,NE]')
    expect(ht).toContain('RewriteRule ^sportarten/bogenschießen/?$ /sport/bogenschiessen/ [R=301,L,NE]')
    expect(ht.match(/^ {2}RewriteRule \^/gm)).toHaveLength(Object.keys(legacyRedirects).length)
  })

  it('sperrt Formular-Interna und nutzt die eigene 404-Seite', () => {
    expect(ht).toContain('<FilesMatch "^(_.*\\.php|config\\.json)$">')
    const internal = new RegExp(ht.match(/<FilesMatch "([^"]+)">/)[1])
    for (const f of ['_lib.php', '_altcha.php', '_altcha-key.php', 'config.json'])
      expect(internal.test(f), f).toBe(true)
    for (const f of ['contact.php', 'spende.php', 'altcha.php']) expect(internal.test(f), f).toBe(false)
    expect(ht).toContain('Require all denied')
    expect(ht).toContain('ErrorDocument 404 /404.html')
    expect(ht).toContain('Options -Indexes')
  })

  it('erzwingt HTTPS nur, wenn eingeschaltet', () => {
    expect(ht).not.toContain('Strict-Transport-Security')
    const https = buildHtaccess({ redirects: {}, forceHttps: true })
    expect(https).toContain('RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L,NE]')
    expect(https).toContain('RewriteCond %{REQUEST_URI} !^/\\.well-known/')
    expect(https).toContain('Strict-Transport-Security')
  })

  it('leitet die Adresse ohne www in einem Schritt auf die Hauptadresse um', () => {
    const http = buildHtaccess({ canonicalHost: 'www.sportverein-hochhausen.de' })
    expect(http).toContain('RewriteCond %{HTTP_HOST} ^sportverein-hochhausen\\.de$ [NC]')
    expect(http).toContain('RewriteRule ^ %{REQUEST_SCHEME}://www.sportverein-hochhausen.de%{REQUEST_URI} [R=301,L,NE]')
    const https = buildHtaccess({ canonicalHost: 'www.sportverein-hochhausen.de', forceHttps: true })
    expect(https).toContain('RewriteRule ^ https://www.sportverein-hochhausen.de%{REQUEST_URI} [R=301,L,NE]')
    // Host-Regel steht vor der HTTPS-Regel → kein doppelter Sprung
    expect(https.indexOf('HTTP_HOST} ^sportverein')).toBeLessThan(https.indexOf('%{HTTPS} !=on'))
    // umgekehrt: Hauptadresse ohne www
    expect(buildHtaccess({ canonicalHost: 'sportverein-hochhausen.de' })).toContain(
      'RewriteCond %{HTTP_HOST} ^www\\.sportverein-hochhausen\\.de$ [NC]',
    )
  })

  it('lehnt Weiterleitungen mit Leerzeichen ab', () => {
    expect(() => buildHtaccess({ redirects: { 'alte seite': '/neu/' } })).toThrow()
  })

  it('Schalter in src/data/hosting.js ist ein Boolean', () => {
    expect(typeof hosting.forceHttps).toBe('boolean')
  })

  it('Assets mit Hash dürfen lange gecacht werden', () => {
    expect(ASSETS_HTACCESS).toContain('immutable')
  })
})

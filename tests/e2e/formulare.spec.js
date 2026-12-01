/* Kontakt- und Spendenformular gegen echtes PHP (public/api/*.php).
   mail() schreibt in SVH_MAIL_LOG (siehe playwright.config.js) – es geht keine echte E-Mail raus.
   Spamschutz: mit JavaScript löst das echte ALTCHA-Widget die Aufgabe von /api/altcha.php; ohne JavaScript wird das
   Wort aus data/forms.js getippt. Die Endpunkt-Tests bauen ALTCHA-Aufgaben mit der offiziellen JS-Bibliothek
   (altcha/lib) und dem Schlüssel aus dem Build – so wird auch geprüft, dass PHP und altcha-lib gleich signieren. */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { createChallenge, pbkdf2, solveChallenge } from 'altcha/lib'
import { spamCheck } from '../../src/data/forms.js'

test.skip(process.env.SVH_E2E_PHP !== '1', 'Formular-Tests brauchen PHP (laufen in der CI)')

const mails = () =>
  existsSync(process.env.SVH_MAIL_LOG) ? readFileSync(process.env.SVH_MAIL_LOG, 'utf8').split(/^(?=To: )/m) : []
const mailWith = (marker) => mails().find((m) => m.includes(marker))
const headerBlock = (mail) => mail.split(/\r?\n\r?\n/)[0]
const marker = (info) => `E2E-${info.project.name}-${Date.now()}-${Math.round(Math.random() * 1e6)}`

/* Zeitsperre: gilt als Spam, wenn weniger als 3 s seit dem Laden vergangen sind */
const backdate = (form) => form.locator('[name="ts"]').evaluate((el) => (el.value = String(Date.now() - 5000)))

/* Das Widget startet beim ersten Klick ins Formular; warten, bis der Haken gesetzt ist */
const captchaSolved = (form) =>
  expect.poll(() => form.locator('altcha-widget').evaluate((w) => w.getState?.()), { timeout: 60_000 }).toBe('verified')

const altchaKey = () => {
  const file = readFileSync(path.join(process.env.SVH_STATIC_DIR, 'api/_altcha-key.php'), 'utf8')
  return file.match(/return '([0-9a-f]{64})';/)[1]
}

/* Gültige Lösung wie vom Widget (Feld „altcha“), signiert mit dem Schlüssel des Builds */
async function altchaPayload({ expiresAt = Math.floor(Date.now() / 1000) + 600, secret = altchaKey() } = {}) {
  const challenge = await createChallenge({
    algorithm: 'PBKDF2/SHA-256',
    cost: 5000,
    counter: 3,
    deriveKey: pbkdf2.deriveKey,
    expiresAt,
    hmacSignatureSecret: secret,
  })
  const solution = await solveChallenge({ challenge, deriveKey: pbkdf2.deriveKey })
  return Buffer.from(JSON.stringify({ challenge, solution })).toString('base64')
}

const contactFields = (m, extra = {}) => ({
  name: 'Erika Muster',
  email: 'erika@example.com',
  topic: 'mitgliedschaft',
  message: `Testnachricht ${m} – bitte ignorieren.`,
  consent: 'ja',
  ts: String(Date.now() - 5000),
  spamcheck: spamCheck.word,
  ...extra,
})

test('Kontaktformular sendet per JavaScript und zeigt die Bestätigung', async ({ page }, info) => {
  test.slow() // ALTCHA rechnet ein paar Sekunden
  const m = marker(info)
  await page.goto('/kontakt/')
  const form = page.locator('form[action="/api/contact.php"]')
  await form.locator('[name="name"]').fill('Erika Muster')
  await form.locator('[name="email"]').fill('erika@example.com')
  await form.locator('[name="topic"]').selectOption('probetraining')
  await form.locator('[name="message"]').fill(`Hallo, ich möchte gern mitmachen. ${m}`)
  await form.locator('[name="consent"]').check()
  await expect(form.locator('[name="spamcheck"]')).toBeHidden()
  await captchaSolved(form)
  await backdate(form)
  await form.locator('[type="submit"]').click()

  await expect(form.locator('.svh-form__success')).toContainText('Danke')
  await expect.poll(() => Boolean(mailWith(m))).toBe(true)
  const mail = mailWith(m)
  expect(mail).toContain('Anliegen: Probetraining / Schnuppern')
  expect(mail).toContain('E-Mail: erika@example.com')
  expect(headerBlock(mail)).toMatch(/^Reply-To: "Erika Muster" <erika@example\.com>\r?$/m)
  expect(headerBlock(mail)).toMatch(/^Content-Type: text\/plain; charset=UTF-8\r?$/m)
})

test.describe('ohne JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('Kontaktformular leitet auf die Danke-Seite weiter', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'einmal genügt')
    const m = marker(info)
    await page.goto('/kontakt/')
    const form = page.locator('form[action="/api/contact.php"]')
    await form.locator('[name="name"]').fill('Max Ohnejs')
    await form.locator('[name="email"]').fill('max@example.com')
    await form.locator('[name="message"]').fill(`Nachricht ohne JavaScript ${m}`)
    await form.locator('[name="consent"]').check()
    await form.locator('[name="spamcheck"]').fill(spamCheck.word.toLowerCase())
    await form.locator('[type="submit"]').click()

    await expect(page).toHaveURL(/\/kontakt\/danke\/$/)
    expect(mailWith(m)).toBeTruthy()
  })

  test('falsches Wort beim Spamschutz → Fehlerseite, keine Mail', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'einmal genügt')
    const m = marker(info)
    await page.goto('/kontakt/')
    const form = page.locator('form[action="/api/contact.php"]')
    await form.locator('[name="name"]').fill('Max Ohnejs')
    await form.locator('[name="email"]').fill('max@example.com')
    await form.locator('[name="message"]').fill(`Nachricht ohne JavaScript ${m}`)
    await form.locator('[name="consent"]').check()
    await form.locator('[name="spamcheck"]').fill('Tauberbischofsheim')
    await form.locator('[type="submit"]').click()

    await expect(page).toHaveURL(/\/kontakt\/fehler\/$/)
    expect(mailWith(m)).toBeUndefined()
  })
})

test('Spendenformular: eigener Betrag mit Quittung, Bestätigung nennt die Bankverbindung', async ({ page }, info) => {
  test.slow() // ALTCHA rechnet ein paar Sekunden
  const m = marker(info)
  await page.goto('/spenden/')
  const form = page.locator('form[action="/api/spende.php"]')
  await form.locator('.svh-amount', { hasText: 'Anderer Betrag' }).click()
  await form.locator('[name="amountOther"]').fill('25')
  await form.locator('[name="name"]').fill('Sabine Spender')
  await form.locator('[name="email"]').fill('sabine@example.com')
  await form.locator('[name="receipt"]').check()
  await form.locator('[name="street"]').fill('Hauptstraße 1')
  await form.locator('[name="city"]').fill('97941 Tauberbischofsheim')
  await form.locator('[name="message"]').fill(m)
  await form.locator('[name="consent"]').check()
  await captchaSolved(form)
  await backdate(form)
  await form.locator('[type="submit"]').click()

  await expect(form.locator('.svh-form__success')).toContainText('IBAN')
  await expect.poll(() => Boolean(mailWith(m))).toBe(true)
  const mail = mailWith(m)
  expect(mail).toContain('Betrag: 25 €')
  expect(mail).toContain('Spendenquittung gewünscht: ja')
  expect(mail).toContain('Anschrift: Hauptstraße 1, 97941 Tauberbischofsheim')
})

test.describe('Endpunkte direkt', () => {
  test.skip(({ isMobile }) => isMobile, 'kein Browser nötig – einmal genügt')
  const json = { Accept: 'application/json' }

  test('Header-Injection über den Namen ist wirkungslos', async ({ request }, info) => {
    const m = marker(info)
    const res = await request.post('/api/contact.php', {
      headers: json,
      form: contactFields(m, { name: 'Max\r\nBcc: evil@example.com' }),
    })
    expect(res.status()).toBe(200)
    await expect.poll(() => Boolean(mailWith(m))).toBe(true)
    const head = headerBlock(mailWith(m))
    expect(head).not.toMatch(/^Bcc:/im)
    expect(head).toMatch(/^Reply-To: "Max Bcc: evil@example\.com" <erika@example\.com>\r?$/m)
  })

  test('Honeypot: antwortet „ok“, verschickt aber nichts', async ({ request }, info) => {
    const m = marker(info)
    const res = await request.post('/api/contact.php', {
      headers: json,
      form: contactFields(m, { website: 'https://spam.example' }),
    })
    expect(await res.json()).toMatchObject({ ok: true })
    await new Promise((r) => setTimeout(r, 500))
    expect(mailWith(m)).toBeUndefined()
  })

  test('zu schnell abgeschickt → 429 spam', async ({ request }, info) => {
    const res = await request.post('/api/contact.php', {
      headers: json,
      form: contactFields(marker(info), { ts: String(Date.now()) }),
    })
    expect(res.status()).toBe(429)
    expect(await res.json()).toEqual({ ok: false, error: 'spam' })
  })

  test('ALTCHA-Aufgabe: frisch signiert, nicht cachebar, nur per GET', async ({ request }) => {
    const res = await request.get('/api/altcha.php')
    expect(res.status()).toBe(200)
    expect(res.headers()['cache-control']).toBe('no-store')
    const { parameters: p, signature } = await res.json()
    expect(p).toMatchObject({ algorithm: 'PBKDF2/SHA-256', cost: 5000, keyLength: 32 })
    expect(p.keyPrefix).toMatch(/^[0-9a-f]{32}$/)
    expect(p.nonce).toMatch(/^[0-9a-f]{32}$/)
    expect(p.salt).toMatch(/^[0-9a-f]{32}$/)
    expect(p.expiresAt - Date.now() / 1000).toBeGreaterThan(25 * 60)
    expect(signature).toMatch(/^[0-9a-f]{64}$/)
    const again = await (await request.get('/api/altcha.php')).json()
    expect(again.parameters.nonce).not.toBe(p.nonce)
    expect((await request.post('/api/altcha.php')).status()).toBe(405)
  })

  test('ALTCHA-Lösung wird angenommen – aber nur einmal', async ({ request }, info) => {
    const altcha = await altchaPayload()
    const first = marker(info)
    const res = await request.post('/api/contact.php', {
      headers: json,
      form: contactFields(first, { spamcheck: '', altcha }),
    })
    expect(res.status()).toBe(200)
    await expect.poll(() => Boolean(mailWith(first))).toBe(true)

    const second = marker(info)
    const replay = await request.post('/api/contact.php', {
      headers: json,
      form: contactFields(second, { spamcheck: '', altcha }),
    })
    expect(replay.status()).toBe(403)
    expect(await replay.json()).toEqual({ ok: false, error: 'captcha' })
    await new Promise((r) => setTimeout(r, 500))
    expect(mailWith(second)).toBeUndefined()
  })

  test('Spamschutz fehlt, falsch oder abgelaufen → 403 captcha, keine Mail', async ({ request }, info) => {
    const valid = JSON.parse(Buffer.from(await altchaPayload(), 'base64').toString())
    const encode = (o) => Buffer.from(JSON.stringify(o)).toString('base64')
    const tampered = structuredClone(valid)
    tampered.challenge.parameters.cost = 1
    const cases = {
      'ohne Spamschutz': { spamcheck: '' },
      'falsches Wort': { spamcheck: 'Hochhaus' },
      abgelaufen: { spamcheck: '', altcha: await altchaPayload({ expiresAt: Math.floor(Date.now() / 1000) - 60 }) },
      'fremder Schlüssel': { spamcheck: '', altcha: await altchaPayload({ secret: 'f'.repeat(64) }) },
      'Parameter verändert': { spamcheck: '', altcha: encode(tampered) },
      'Testmodus des Widgets': { spamcheck: '', altcha: encode({ challenge: null, solution: null, test: true }) },
      'kein Base64-JSON': { spamcheck: '', altcha: 'kaputt' },
    }
    for (const [label, extra] of Object.entries(cases)) {
      const m = marker(info)
      const res = await request.post('/api/contact.php', { headers: json, form: contactFields(m, extra) })
      expect(res.status(), label).toBe(403)
      expect(await res.json(), label).toEqual({ ok: false, error: 'captcha' })
      expect(mailWith(m), label).toBeUndefined()
    }
  })

  test('fehlende Einwilligung → 422 invalid', async ({ request }, info) => {
    const res = await request.post('/api/spende.php', {
      headers: json,
      form: {
        name: 'Ohne Haken',
        email: 'x@example.com',
        amount: '50',
        ts: String(Date.now() - 5000),
        note: marker(info),
      },
    })
    expect(res.status()).toBe(422)
    expect(await res.json()).toEqual({ ok: false, error: 'invalid' })
  })

  test('GET leitet zurück zum Formular, Interna sind gesperrt', async ({ request }) => {
    const get = await request.get('/api/contact.php', { maxRedirects: 0 })
    expect(get.status()).toBe(303)
    expect(get.headers()['location']).toBe('/kontakt/')
    for (const internal of ['config.json', '_lib.php', '_altcha.php', '_altcha-key.php']) {
      expect((await request.get(`/api/${internal}`)).status(), internal).toBe(403)
    }
  })
})

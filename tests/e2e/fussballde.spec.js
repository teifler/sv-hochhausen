/* /api/fussballde.php + Live-Anzeige auf der Fußballseite.
   Endpunkt-Tests nur mit PHP (in der CI erzwungen): er liest hier tests/fixtures/fussballde/*.html statt
   fussball.de (SVH_FBDE_SOURCE, siehe playwright.config.js) – die Zahlen dort unterscheiden sich bewusst vom
   Build-Stand. Die Tests der Live-Anzeige ersetzen die Antwort per page.route und laufen auch ohne PHP. */
import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { fussballde } from '../../src/data/fussballde.js'
import { parseMatchplan, parseTable } from '../../src/lib/fussballde.js'

const OWN_NAME = "SpG Hochhausen/Tauberb.'heim 3"
const TEAM = fussballde.teams[0]
const fixture = (name) => readFileSync(new URL(`../fixtures/fussballde/${name}.html`, import.meta.url), 'utf8')

test.describe('Endpunkt (PHP)', () => {
  test.skip(process.env.SVH_E2E_PHP !== '1', 'fussball.de-Endpunkt braucht PHP (läuft in der CI)')

  test('liefert Tabelle und Spielplan als JSON', async ({ request }) => {
    const res = await request.get('/api/fussballde.php')
    expect(res.status()).toBe(200)
    expect(res.headers()['content-type']).toContain('application/json')
    expect(res.headers()['cache-control']).toContain('no-store')
    const data = await res.json()
    expect(data.ok).toBe(true)
    const team = data.teams[TEAM.id]
    expect(team.tableAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(team.fixturesAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(team.standing).toMatchObject({ rank: 2, points: 15, games: 8, won: 4, drawn: 3, lost: 1, goals: '21:12' })
    expect(team.table.map((r) => r.rank)).toEqual([1, 2, 2])
    expect(team.table[1].name).toBe(OWN_NAME)
    expect(team.fixtures).toHaveLength(2)
    expect(team.fixtures[0]).toMatchObject({ date: '2027-04-09', time: '19:00', isHome: true, provisional: true })
    expect(team.fixtures[1]).toMatchObject({ date: '2027-04-18', isHome: false, competition: 'Kreispokal' })
    expect(team.fixtures[1].time).toBeUndefined()
  })

  test('PHP-Parser liefert dasselbe wie lib/fussballde.js', async ({ request }) => {
    const team = (await (await request.get('/api/fussballde.php')).json()).teams[TEAM.id]
    const js = parseTable(fixture('table'), TEAM.teamId, team.standing.asOf)
    expect(team.standing).toEqual(js.standing)
    expect(team.table).toEqual(js.table)
    expect(team.fixtures).toEqual(parseMatchplan(fixture('matchplan'), { teamId: TEAM.teamId, team: TEAM.id }))
  })

  test('nur GET, Parser-Datei gesperrt', async ({ request }) => {
    expect((await request.post('/api/fussballde.php')).status()).toBe(405)
    expect((await request.get('/api/_fussballde.php')).status()).toBe(403)
  })

  test('Fußballseite übernimmt den Live-Stand', async ({ page }) => {
    await page.goto('/fussball/')
    const standing = page.locator('[data-fbde-live]')
    await expect(standing.locator('[data-fbde-field="rank"]')).toHaveText('2.')
    await expect(standing.locator('[data-fbde-field="points"]')).toHaveText('15')
    await expect(standing.locator('[data-fbde-field="record"]')).toHaveText('4 / 3 / 1')
    await expect(standing.locator('[data-fbde-note]')).toContainText('Uhr laut fussball.de')

    const table = page.locator('[data-fbde-table]')
    await expect(table).toBeVisible()
    await expect(table.locator('tbody tr')).toHaveCount(3)
    await expect(table.locator('tr.is-own th')).toContainText(OWN_NAME)
    await expect(table.locator('tr.is-own th .svh-visually-hidden')).toHaveText('(unsere Mannschaft)')
  })
})

/* Antwort wie vom Endpunkt, gebaut mit dem JS-Parser aus den nachgebauten Seiten */
function liveResponse(tableAt) {
  const parsed = parseTable(fixture('table'), TEAM.teamId, tableAt.slice(0, 10))
  return { ok: true, teams: { [TEAM.id]: { tableAt, ...parsed } } }
}

async function mockEndpoint(page, body) {
  await page.route('**/api/fussballde.php', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

test.describe('Live-Anzeige', () => {
  test('neuere Live-Daten ersetzen Stand und Tabelle, ohne Konsolenfehler', async ({ page }) => {
    const errors = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(e.message))
    await mockEndpoint(page, liveResponse(new Date(Date.now() + 60_000).toISOString()))
    await page.goto('/fussball/')
    await expect(page.locator('[data-fbde-live] [data-fbde-field="rank"]')).toHaveText('2.')
    await expect(page.locator('[data-fbde-live] [data-fbde-note]')).toContainText('Uhr laut fussball.de')
    const table = page.locator('[data-fbde-table]')
    await expect(table).toBeVisible()
    await expect(table.locator('tbody tr')).toHaveCount(3)
    await expect(table.locator('tr.is-own th .svh-visually-hidden')).toHaveText('(unsere Mannschaft)')
    expect(errors).toEqual([])
  })

  test('ältere Live-Daten ersetzen den Build-Stand nicht', async ({ page }) => {
    /* Build-Zeit im HTML in die Zukunft setzen → Live-Daten gelten als älter */
    await page.route('**/fussball/', async (route) => {
      const res = await route.fetch()
      const html = (await res.text()).replace(
        /(data-fbde-(?:live|table)="[^"]+")/g,
        '$1 data-fbde-updated="2999-01-01T00:00:00Z"',
      )
      await route.fulfill({ response: res, body: html })
    })
    await mockEndpoint(page, liveResponse('2026-01-01T00:00:00Z'))
    const response = page.waitForResponse('**/api/fussballde.php')
    await page.goto('/fussball/')
    await response
    await page.waitForTimeout(300) /* Skript wertet die Antwort aus */
    const rank = page.locator('[data-fbde-live] [data-fbde-field="rank"]')
    await expect(rank).toHaveText(`${fussballde.standing.rank}.`)
    await expect(page.locator('[data-fbde-live] [data-fbde-note]')).not.toContainText('Uhr')
    await expect(page.locator('[data-fbde-table]')).toBeHidden()
  })

  test('{ok: false} lässt den Build-Stand stehen', async ({ page }) => {
    await mockEndpoint(page, { ok: false, error: 'unavailable' })
    const response = page.waitForResponse('**/api/fussballde.php')
    await page.goto('/fussball/')
    await response
    await page.waitForTimeout(300)
    await expect(page.locator('[data-fbde-live] [data-fbde-field="rank"]')).toHaveText(`${fussballde.standing.rank}.`)
  })
})

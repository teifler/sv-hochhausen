import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cleanText, matchplanUrl, parseMatchplan, parseTable, tableUrl } from '../src/lib/fussballde.js'
import { fussballde } from '../src/data/fussballde.js'

/* Nachgebaute Ausschnitte im Aufbau der fussball.de-Teamseite (keine Originaldaten).
   Dieselben Dateien nutzt der E2E-Test für /api/fussballde.php (SVH_FBDE_SOURCE). */
const read = (name) => readFileSync(new URL(`./fixtures/fussballde/${name}.html`, import.meta.url), 'utf8')
const TABLE = read('table')
const PLAN = read('matchplan')
const OWN = fussballde.teams[0].teamId
const OWN_NAME = "SpG Hochhausen/Tauberb.'heim 3"

describe('fussball.de-Parser', () => {
  it('cleanText entfernt Tags, Entities, Null-Breite-Zeichen und Schrift-Platzhalter', () => {
    expect(cleanText('<b>SpG A/&#8203;B&#039;s</b>\n\t  3 &#xE68C;')).toBe("SpG A/B's 3")
    expect(cleanText('a&nbsp;&amp;&nbsp;b')).toBe('a & b')
  })

  it('cleanText dekodiert Umlaute und Striche, ungültige Codepunkte werfen nicht', () => {
    expect(cleanText('Gr&uuml;nenw&ouml;rt &Auml;&Ouml;&Uuml;&auml;&szlig; &ndash; &mdash;')).toBe(
      'Grünenwört ÄÖÜäß – —',
    )
    expect(cleanText('a &#x110000; &#0; &#xD800; &unbekannt; b')).toBe('a &#x110000; &#0; &#xD800; &unbekannt; b')
  })

  it('baut die Abruf-Adressen aus der Team-ID', () => {
    expect(tableUrl('ABC')).toBe('https://www.fussball.de/ajax.team.table/-/team-id/ABC')
    expect(matchplanUrl('ABC')).toContain('/team-id/ABC/')
  })

  it('liest Tabelle und eigenen Stand; gleicher Platz ohne Zahl übernimmt den vorigen', () => {
    const r = parseTable(TABLE, OWN, '2026-12-09')
    expect(r.standing).toEqual({
      asOf: '2026-12-09',
      rank: 2,
      points: 15,
      games: 8,
      won: 4,
      drawn: 3,
      lost: 1,
      goals: '21:12',
    })
    expect(r.table).toHaveLength(3)
    expect(r.table[0]).toMatchObject({ rank: 1, name: 'FC Beispiel 2', games: 8, won: 6, goals: '25:11', points: 19 })
    expect(r.table[1].name).toBe(OWN_NAME)
    expect(r.table[2].rank).toBe(2)
  })

  it('verwirft Zeilen mit leerer Zahl-Zelle (wie der PHP-Port)', () => {
    const broken = TABLE.replace('<td class="column-points">19</td>', '<td class="column-points"> </td>')
    const r = parseTable(broken, OWN, '2026-12-09')
    expect(r.table.map((t) => t.name)).not.toContain('FC Beispiel 2')
    expect(r.table).toHaveLength(2)
  })

  it('liefert null, wenn das eigene Team fehlt oder die Seite anders aussieht', () => {
    expect(parseTable(TABLE, 'FREMD', '2026-12-09')).toBeNull()
    expect(parseTable('<html>Wartung</html>', OWN, '2026-12-09')).toBeNull()
  })

  it('liest nur eigene Spiele, ohne „spielfrei“, mit Heim/Auswärts und fehlender Uhrzeit', () => {
    const url = 'https://www.fussball.de/spiel/beispiel/-/spiel/TESTSPIEL1'
    expect(parseMatchplan(PLAN, { teamId: OWN, team: 'herren' })).toEqual([
      {
        team: 'herren',
        date: '2027-04-09',
        time: '19:00',
        home: OWN_NAME,
        away: 'FC Beispiel 2',
        isHome: true,
        competition: 'Kreisklasse B',
        provisional: true,
        url,
      },
      {
        team: 'herren',
        date: '2027-04-18',
        home: 'TSV Muster 2',
        away: OWN_NAME,
        isHome: false,
        competition: 'Kreispokal',
        provisional: true,
        url,
      },
    ])
  })

  it('liefert null ohne erkannte Spiele (Rückfall auf die Daten von Hand)', () => {
    expect(parseMatchplan('<html></html>', { teamId: OWN, team: 'herren' })).toBeNull()
    expect(parseMatchplan(PLAN.replace('vorläufige Spiele', ''), { teamId: OWN, team: 'herren' })[0].provisional).toBe(
      false,
    )
  })
})

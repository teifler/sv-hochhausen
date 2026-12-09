/* =========================================================
   fussball.de: Tabelle und Spielplan aus den öffentlichen
   Team-Seiten lesen (beim Build, scripts/prebuild.mjs).
   Reine Funktionen ohne DOM – getestet in tests/fussballde.test.js.

   fussball.de hat keine offizielle API. Gelesen werden die
   HTML-Abschnitte, die die Team-Seite selbst nachlädt.
   Ergebnisse sind dort per Schrift verschleiert und werden
   bewusst NICHT ausgewertet – nur Termine und Tabelle.
   Erkennt der Parser nichts, liefert er null; die Seite nutzt
   dann die Werte aus src/data/fussballde.js.
   ========================================================= */

const BASE = 'https://www.fussball.de'

export function tableUrl(teamId) {
  return `${BASE}/ajax.team.table/-/team-id/${teamId}`
}

export function matchplanUrl(teamId) {
  return (
    `${BASE}/ajax.team.matchplan/-/mime-type/HTML/mode/PAGE/prev-season-allowed/false/show-filter/false` +
    `/team-id/${teamId}/max/50/offset/0`
  )
}

/* Benannte Entities: die üblichen plus deutsche Umlaute und Gedankenstriche. Der PHP-Port
   (public/api/_fussballde.php) dekodiert per html_entity_decode alle HTML5-Entities – fussball.de
   nutzt in den gelesenen Abschnitten nur diese hier (Zahlen-Entities decken den Rest ab). */
const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  auml: 'ä',
  ouml: 'ö',
  uuml: 'ü',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  szlig: 'ß',
  ndash: '–',
  mdash: '—',
}

/* &#…; → Zeichen; ungültige Codepunkte (0, Surrogate, > U+10FFFF) bleiben stehen statt zu werfen */
function codePoint(match, n) {
  const valid = Number.isInteger(n) && n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff)
  return valid ? String.fromCodePoint(n) : match
}

/* HTML-Text → einfacher Text (Entities, Null-Breite-Leerzeichen, Mehrfach-Leerraum) */
export function cleanText(html = '') {
  return String(html ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => codePoint(m, parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => codePoint(m, Number(d)))
    .replace(/&([a-z][a-z0-9]*);/gi, (m, n) => ENTITIES[n] ?? m)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\uE000-\uF8FF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function rows(html) {
  return String(html).match(/<tr\b[\s\S]*?<\/tr>/gi) || []
}

function cells(row) {
  return [...row.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)].map((m) => ({ attrs: m[1], html: m[2] }))
}

const teamIdOf = (html) => (html.match(/team-id\/([A-Z0-9]+)/) || [])[1] || null
const clubName = (html) => cleanText((html.match(/class="club-name"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '')

/* Tabelle: alle Zeilen + die eigene Zeile als `standing` (Form wie in data/fussballde.js) */
export function parseTable(html, teamId, asOf) {
  const table = []
  let lastRank = null
  for (const row of rows(html)) {
    const td = cells(row)
    const club = td.find((c) => /column-club/.test(c.attrs))
    if (!club) continue
    const rankCell = td.find((c) => /column-rank/.test(c.attrs))
    const rank = Number.parseInt(cleanText(rankCell?.html), 10) || lastRank
    lastRank = rank
    const rest = td.slice(td.indexOf(club) + 1).map((c) => cleanText(c.html))
    // Sp. | G | U | V | Tore | Diff. | Pkt.
    if (rest.length < 7 || !rank) continue
    const [games, won, drawn, lost, rawGoals, , points] = rest
    const goals = rawGoals.replace(/\s*:\s*/g, ':')
    const name = clubName(club.html)
    // wie PHP: jede Zahl muss eine ganze Zahl sein (leere Zelle → Zeile verwerfen)
    if (!name || !/^\d+:\d+$/.test(goals) || [games, won, drawn, lost, points].some((n) => !/^-?\d+$/.test(n))) continue
    const entry = {
      rank,
      name,
      teamId: teamIdOf(club.html),
      games: Number(games),
      won: Number(won),
      drawn: Number(drawn),
      lost: Number(lost),
      goals,
      points: Number(points),
    }
    table.push(entry)
  }
  const own = table.find((t) => t.teamId === teamId)
  if (!own) return null
  const { rank, points, games, won, drawn, lost, goals } = own
  return { standing: { asOf, rank, points, games, won, drawn, lost, goals }, table }
}

const pad = (n) => String(n).padStart(2, '0')

/* „Freitag, 09.04.2027 - 19:00 Uhr | Kreisklasse B“ → Datum, Zeit, Wettbewerb */
function parseHeadline(text) {
  const m = text.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})\s*-\s*(?:(\d{1,2}):(\d{2}))?\s*Uhr\s*\|\s*(.*)$/)
  if (!m) return null
  return {
    date: `${m[3]}-${pad(m[2])}-${pad(m[1])}`,
    time: m[4] ? `${pad(m[4])}:${m[5]}` : null,
    competition: m[6].trim(),
  }
}

/* Spielplan: Spiele des eigenen Teams (ohne „spielfrei“), Form wie data/fussballde.js → fixtures */
export function parseMatchplan(html, { teamId, team }) {
  const provisional = /vorläufige Spiele/i.test(cleanText(html))
  const fixtures = []
  let head = null
  for (const row of rows(html)) {
    if (/row-headline/.test(row)) {
      head = parseHeadline(cleanText(row))
      continue
    }
    const clubs = cells(row).filter((c) => /column-club/.test(c.attrs))
    if (!head || clubs.length !== 2) continue
    const [home, away] = clubs.map((c) => ({ name: clubName(c.html), id: teamIdOf(c.html) }))
    if (!home.name || !away.name) continue
    const isHome = home.id === teamId
    if (!isHome && away.id !== teamId) continue
    const url = (row.match(/href="(https:\/\/www\.fussball\.de\/spiel\/[^"]+)"/) || [])[1]
    fixtures.push({
      team,
      date: head.date,
      ...(head.time ? { time: head.time } : {}),
      home: home.name,
      away: away.name,
      isHome,
      competition: head.competition,
      provisional,
      ...(url ? { url } : {}),
    })
    head = null
  }
  return fixtures.length ? fixtures : null
}

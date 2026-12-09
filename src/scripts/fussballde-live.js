/* =========================================================
   fussball.de live: Tabellenstand + Ligatabelle nach dem Laden
   aktualisieren – über /api/fussballde.php auf dem eigenen
   Webspace (in der Regel höchstens 10 min alt), nie direkt bei
   fussball.de. Ersetzt wird nur, wenn die Tabelle dort neuer ist
   als beim Build (tableAt vs. data-fbde-updated). Ohne PHP
   (astro dev, Vorschau) oder bei Fehlern bleibt still der Stand
   vom letzten Build stehen.
   ========================================================= */

const ENDPOINT = '/api/fussballde.php'

const stamp = new Intl.DateTimeFormat('de-DE', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Berlin',
})

function el(tag, text, className) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = String(text)
  if (className) node.className = className
  return node
}

/* Wie components/SlashBreak.astro: Umbruchstelle nach jedem „/“ */
function slashBreak(target, text) {
  String(text)
    .split('/')
    .forEach((part, i, all) => {
      target.append(i < all.length - 1 ? `${part}/` : part)
      if (i < all.length - 1) target.append(document.createElement('wbr'))
    })
}

/* ISO-Zeit → Millisekunden oder NaN */
const time = (iso) => (iso ? Date.parse(iso) : NaN)

function updateStanding(box, s, tableAt) {
  const set = (field, value) => {
    const node = box.querySelector(`[data-fbde-field="${field}"]`)
    if (node) node.textContent = value
  }
  set('rank', `${s.rank}.`)
  set('points', s.points)
  set('games', s.games)
  set('record', `${s.won} / ${s.drawn} / ${s.lost}`)
  set('goals', s.goals)
  const note = box.querySelector('[data-fbde-note]')
  if (note) note.textContent = `Stand ${stamp.format(new Date(tableAt))} Uhr laut fussball.de.`
}

function updateTable(box, rows) {
  const body = box.querySelector('[data-fbde-rows]')
  if (!body) return
  const own = box.dataset.fbdeTeamId
  body.replaceChildren(
    ...rows.map((r) => {
      const tr = el('tr')
      if (r.teamId === own) tr.className = 'is-own'
      const name = el('th')
      name.scope = 'row'
      slashBreak(name, r.name)
      if (r.teamId === own) name.append(el('span', ' (unsere Mannschaft)', 'svh-visually-hidden'))
      const points = el('td')
      points.append(el('b', r.points))
      tr.append(
        el('td', `${r.rank}.`),
        name,
        el('td', r.games),
        el('td', r.won, 'svh-league__wide'),
        el('td', r.drawn, 'svh-league__wide'),
        el('td', r.lost, 'svh-league__wide'),
        el('td', r.goals),
        points,
      )
      return tr
    }),
  )
  box.hidden = false
}

/* Live-Daten nur übernehmen, wenn sie neuer sind als der Stand im HTML (oder das HTML keine Zeit hat) */
function newer(box, liveAt) {
  const built = time(box.dataset.fbdeUpdated)
  return Number.isNaN(built) || liveAt > built
}

async function load() {
  const standingBox = document.querySelector('[data-fbde-live]')
  const tableBox = document.querySelector('[data-fbde-table]')
  if ((!standingBox && !tableBox) || location.protocol === 'file:') return
  try {
    const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(15000) : undefined
    const res = await fetch(ENDPOINT, { headers: { Accept: 'application/json' }, signal })
    if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return
    const data = await res.json()
    const id = standingBox?.dataset.fbdeLive || tableBox?.dataset.fbdeTable
    const team = data?.ok && data.teams?.[id]
    const liveAt = time(team?.tableAt)
    if (!team || Number.isNaN(liveAt)) return
    if (standingBox && team.standing && newer(standingBox, liveAt)) updateStanding(standingBox, team.standing, liveAt)
    if (tableBox && Array.isArray(team.table) && team.table.length && newer(tableBox, liveAt)) {
      updateTable(tableBox, team.table)
    }
  } catch {
    /* Netz/Server nicht erreichbar oder Zeitüberschreitung – Stand vom Build bleibt */
  }
}

load()

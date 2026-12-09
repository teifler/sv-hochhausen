/* =========================================================
   fussball.de – Fußball beim SV Hochhausen (Tauber)
   ---------------------------------------------------------
   Quelle: Vereinsseite „SV Hochhausen" (Baden) auf fussball.de
   (Zum Sportplatz 10, 97941 Tauberbischofsheim · gegr. 1946 ·
   blau/schwarz/rot), Saison 2026/27, Stand 27.10.2026.
   Spielgemeinschaft mit dem TSV 1863 Tauberbischofsheim
   (laut tsv-1863.de seit der Saison 2000/01).

   AUTOMATISCH: Tabellenstand und Spielplan lädt der Build jede
   Nacht von fussball.de (scripts/prebuild.mjs → lib/fussballde.js).
   `standing` und `fixtures` unten sind nur der Rückfall, falls
   fussball.de nicht erreichbar ist – sie müssen nicht gepflegt
   werden.

   Optional zusätzlich: die offiziellen fussball.de-Widgets
   (Ergebnisse live). Den Widget-Code erzeugt ein Verantwortlicher
   nach Login auf fussball.de unter „Widgets" und fügt ihn unten
   bei `embedHtml` ein (Schritt-für-Schritt: ANPASSEN.md).
   ========================================================= */

const manual = {
  club: 'SV Hochhausen',
  clubUrl: 'https://www.fussball.de/verein/sv-hochhausen-baden/-/id/00ES8GN9A000009DVV0AG08LVUPGND5I',
  clubId: '00ES8GN9A000009DVV0AG08LVUPGND5I',
  district: 'Fußballkreis Tauberbischofsheim',
  association: 'Badischer Fußballverband (bfv)',
  season: '2026/27',
  venue: 'Sportplatz Hochhausen, Zum Sportplatz 10, 97941 Tauberbischofsheim-Hochhausen',
  partner: {
    name: 'TSV 1863 Tauberbischofsheim',
    url: 'https://www.tsv-1863.de',
    since: '2000/01',
  },

  teams: [
    {
      id: 'herren',
      label: 'Herren',
      name: "SpG Hochhausen/Tauberb.'heim 3",
      nameLong: 'SpG Hochhausen/Tauberbischofsheim 3',
      league: 'bfv-Kreisklasse B Tauberbischofsheim · Staffel 2',
      url: "https://www.fussball.de/mannschaft/spg-hochhausen-tauberb'heim-3-sv-hochhausen-baden/-/saison/2627/team-id/02B9AM5MRO000000VS5489B1VU7OHECJ",
      teamId: '02B9AM5MRO000000VS5489B1VU7OHECJ',
    },
  ],

  /* Rückfall: Zwischenstand laut fussball.de (beim Build automatisch ersetzt) */
  standing: {
    asOf: '2026-12-09',
    rank: 6,
    points: 10,
    games: 8,
    won: 3,
    drawn: 1,
    lost: 4,
    goals: '20:24',
  },

  /* Widgets aus fussball.de (Login → „Widgets" → Code kopieren).
     embedHtml: der komplette kopierte Code (div + script) als String.
     widgetId:  alternativ nur die ID für den klassischen Loader.
     Ohne Code zeigt die Seite automatisch Links zu fussball.de. */
  widgets: [
    { id: 'spielplan', team: 'herren', title: 'Spielplan & Ergebnisse', embedHtml: null, widgetId: null },
    { id: 'tabelle', team: 'herren', title: 'Tabelle · Kreisklasse B, Staffel 2', embedHtml: null, widgetId: null },
  ],

  /* Rückfall: nächste Spiele (beim Build automatisch durch den
     Spielplan von fussball.de ersetzt). Vergangene Spiele blendet
     die Seite beim täglichen Neubau automatisch aus. */
  fixtures: [
    {
      team: 'herren',
      date: '2027-04-09',
      time: '19:00',
      home: "SpG Hochhausen/Tauberb.'heim 3",
      away: 'SpG Vikt. Wertheim 3/Grünenwört',
      isHome: true,
      competition: 'Kreisklasse B Tauberbischofsheim · St. 2',
      provisional: true,
    },
  ],
}

/* Beim Build geladene Daten (src/assets/fussballde/live.json, gitignored).
   import.meta.glob gibt es nur in Vite/Astro – in reinem Node (prebuild.mjs)
   wirft der Aufruf, dann gelten die Werte oben. */
function loadLive() {
  try {
    const files = import.meta.glob('../assets/fussballde/live.json', { eager: true, import: 'default' })
    return Object.values(files)[0] || null
  } catch {
    return null
  }
}
const live = loadLive()

/* Nur Teile, die beim Build wirklich geladen wurden, ersetzen den Rückfall. `tableAt` = Abrufzeit
   der Tabelle (ISO) – die Live-Anzeige ersetzt den Build-Stand nur durch neuere Daten. */
function merge(base, data) {
  const t = data?.teams || {}
  const first = t[base.teams[0]?.id] || {}
  const liveFixtures = base.teams.filter((team) => t[team.id]?.fixtures)
  const liveTable = !!(first.standing && first.table)
  return {
    ...base,
    tableAt: liveTable ? first.tableAt || null : null,
    standing: liveTable ? first.standing : base.standing,
    table: liveTable ? first.table : null,
    fixtures: [
      ...base.fixtures.filter((f) => !t[f.team]?.fixtures),
      ...liveFixtures.flatMap((team) => t[team.id].fixtures),
    ],
  }
}

export const fussballde = merge(manual, live)

export function getTeam(id) {
  return fussballde.teams.find((t) => t.id === id) || null
}

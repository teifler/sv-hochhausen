/* =========================================================
   Schlüssel für den Spamschutz ALTCHA (public/api/_altcha.php)
   Entsteht bei jedem Build neu als dist/api/_altcha-key.php (astro.config.mjs)
   und liegt nie im Repository. Ein neuer Build macht offene Aufgaben ungültig –
   wer in dem Moment absendet, setzt den Haken einfach noch einmal.
   ========================================================= */
import { randomBytes } from 'node:crypto'

export const ALTCHA_KEY_FILE = 'api/_altcha-key.php'

export function altchaKeyFile(key = randomBytes(32).toString('hex')) {
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('ALTCHA-Schlüssel muss 64 Hex-Zeichen haben')
  return `<?php\n/* Erzeugt beim Build (src/lib/altcha.js) – geheim, per .htaccess gesperrt */\nreturn '${key}';\n`
}

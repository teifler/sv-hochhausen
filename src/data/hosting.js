/* =========================================================
   Webspace-Einstellungen (nur öffentliche Schalter, KEINE Zugangsdaten –
   die stehen ausschließlich in der lokalen .env und in GitHub-Secrets)
   ========================================================= */
export const hosting = {
  /* Alle Aufrufe auf https:// umleiten + HSTS. Nur true, solange das SSL-Zertifikat
     für die Domain (mit und ohne www) aktiv ist – sonst ist die Seite nicht erreichbar.
     Zertifikat aktiv seit 19.11.2026 (Let's Encrypt, verlängert sich automatisch). */
  forceHttps: true,
}

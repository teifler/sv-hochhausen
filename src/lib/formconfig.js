/* Konfiguration für die PHP-Skripte (wird als /api/config.json gebaut): Formulare + fussball.de-Teams */
import { donate } from '../data/donate.js'
import { contactTopics, formMail, spamCheck } from '../data/forms.js'
import { fussballde } from '../data/fussballde.js'

export function formConfig() {
  const b = donate.bank
  return {
    mailTo: formMail.to,
    donationTo: formMail.donationTo || formMail.to,
    mailFrom: formMail.from,
    fromName: formMail.fromName,
    topics: Object.fromEntries(contactTopics),
    spamWord: spamCheck.word,
    bank: b.iban
      ? {
          holder: b.holder || 'Sportverein 1946 Hochhausen/Tauber e.V.',
          iban: b.iban,
          bankName: b.bankName || '',
          reference: b.reference || '',
        }
      : null,
    fussballde: { teams: fussballde.teams.map(({ id, teamId }) => ({ id, teamId })) },
  }
}

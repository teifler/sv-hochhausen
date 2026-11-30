/* =========================================================
   Formulare: Versand per fetch (ohne Neuladen), Fallback =
   normales Absenden. Spamschutz: Honeypot + Zeitstempel +
   ALTCHA (components/SpamCheck.astro, public/api/_altcha.php) –
   das Widget wird erst bei Bedarf nachgeladen (loadAltcha).
   ========================================================= */
/* ALTCHA-Widget (≈ 120 kB) erst laden, wenn das Formular in die Nähe kommt oder ein Feld den Fokus bekommt –
   nicht schon beim Seitenaufruf: schnellerer Seitenaufbau, weniger Daten für alle, die nur lesen. */
let altchaReady = null
function loadAltcha() {
  altchaReady ||= import('altcha')
    .then(() => import('altcha/i18n/de'))
    .then(() => {
      /* Deutsche Texte des Widgets in Du-Form (wie die übrige Website) */
      const altcha = globalThis.$altcha
      altcha.i18n.set('de', {
        ...altcha.i18n.get('de'),
        error: 'Prüfung fehlgeschlagen. Bitte versuch es noch einmal.',
        expired: 'Prüfung abgelaufen. Bitte setz den Haken noch einmal.',
      })
      /* Entwicklung (astro dev) und Vorschau laufen ohne PHP: Widget nur simulieren */
      if (import.meta.env.DEV || window.SVH_PREVIEW) altcha.defaults.set({ test: true })
    })
  return altchaReady
}

const OK_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.1V12a10 10 0 1 1-5.9-9.1"/><path d="M22 4L12 14.01l-3-3"/></svg>'
const ERR_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>'

const MESSAGES = {
  not_configured:
    'Der E-Mail-Versand ist auf dieser Website noch nicht eingerichtet. Bitte schreib uns direkt an <a href="mailto:info@sportverein-hochhausen.de">info@sportverein-hochhausen.de</a>.',
  invalid: 'Bitte prüfe deine Angaben – ein Pflichtfeld fehlt oder ist ungültig.',
  spam: 'Das ging etwas zu schnell. Bitte warte einen Moment und sende das Formular erneut.',
  captcha:
    'Die Sicherheitsprüfung hat nicht geklappt. Bitte setz den Haken bei „Ich bin kein Roboter“ noch einmal und sende das Formular erneut.',
  captcha_word:
    'Die Sicherheitsprüfung hat nicht geklappt. Bitte tippe das Wort beim Spamschutz genau so ein und sende das Formular erneut.',
  send_failed:
    'Die Nachricht konnte gerade nicht gesendet werden. Bitte versuche es später erneut oder schreib an <a href="mailto:info@sportverein-hochhausen.de">info@sportverein-hochhausen.de</a>.',
  network:
    'Keine Verbindung zum Server. Bitte prüfe deine Internetverbindung oder schreib an <a href="mailto:info@sportverein-hochhausen.de">info@sportverein-hochhausen.de</a>.',
}

function setStatus(form, ok, html) {
  const box = form.querySelector('[data-form-status]')
  if (!box) return
  box.innerHTML = `<div class="${ok ? 'svh-form__success' : 'svh-form__error'}">${ok ? OK_ICON : ERR_ICON}<div>${html}</div></div>`
  box.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

function stamp(form) {
  const ts = form.querySelector('input[name="ts"]')
  if (ts) ts.value = String(Date.now())
}

/* Spamschutz: ALTCHA-Widget nutzen, wenn der Browser es kann – sonst (oder bei einem Fehler im Widget)
   das Wort eintippen lassen wie ohne JavaScript. Gibt das Widget zurück oder null. */
function setupCaptcha(form) {
  const box = form.querySelector('[data-captcha]')
  if (!box) return null
  const widget = box.querySelector('altcha-widget')
  const word = box.querySelector('[data-captcha-fallback]')
  const useWord = () => {
    widget?.remove()
    box.classList.add('is-fallback')
    if (word) word.disabled = false
  }
  const supported = window.isSecureContext && window.crypto?.subtle && window.Worker && window.customElements
  if (!widget || !supported) {
    useWord()
    return null
  }
  /* Mit Widget wird das Wort nicht gebraucht (und nicht mitgeschickt) */
  if (word) word.disabled = true
  widget.addEventListener('statechange', (e) => {
    if (e.detail?.state === 'error') useWord()
  })
  /* Abgelaufen (nach 30 Minuten): zurücksetzen – beim nächsten Klick ins Formular startet die Prüfung neu */
  widget.addEventListener('expired', () => widget.reset?.())

  /* Nachladen: Formular kommt in die Nähe des Bildschirms oder ein Feld bekommt den Fokus. Lag der Fokus schon
     im Formular, bevor das Widget da war, die Prüfung gleich starten (auto="onfocus" hätte ihn verpasst). */
  let ready = false
  const start = () =>
    loadAltcha().then(
      () => {
        if (ready) return
        ready = true
        if (form.contains(document.activeElement) && widget.getState?.() === 'unverified') widget.verify?.()
      },
      () => useWord(),
    )
  form.addEventListener('focusin', start, { once: true })
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((en) => en.isIntersecting)) {
          io.disconnect()
          start()
        }
      },
      { rootMargin: '400px 0px' },
    )
    io.observe(form)
  } else start()
  return widget
}

for (const form of document.querySelectorAll('form[data-ajax-form]')) {
  if (form.dataset.bound) continue
  form.dataset.bound = '1'
  stamp(form)
  const captcha = setupCaptcha(form)

  /* Anliegen aus der URL vorwählen (?anliegen=sponsoring) */
  const topic = new URLSearchParams(location.search).get('anliegen')
  const sel = form.querySelector('select[name="topic"]')
  if (topic && sel && [...sel.options].some((o) => o.value === topic)) sel.value = topic

  /* Spenden: eigener Betrag & Spendenquittung */
  const otherField = form.querySelector('[data-amount-other-field]')
  const otherInput = otherField?.querySelector('input')
  form.querySelectorAll('input[name="amount"]').forEach((r) =>
    r.addEventListener('change', () => {
      const on = form.querySelector('[data-amount-other]')?.checked
      if (otherField) otherField.hidden = !on
      if (otherInput) {
        otherInput.required = !!on
        if (on) otherInput.focus()
      }
    }),
  )
  const receipt = form.querySelector('[data-receipt-toggle]')
  const receiptFields = form.querySelector('[data-receipt-fields]')
  receipt?.addEventListener('change', () => {
    if (!receiptFields) return
    receiptFields.hidden = !receipt.checked
    receiptFields.querySelectorAll('input').forEach((i) => (i.required = receipt.checked))
  })

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (!form.reportValidity()) return
    /* Vorschau-Version (ohne Server): nichts senden */
    if (window.SVH_PREVIEW) {
      setStatus(
        form,
        true,
        '<strong>Vorschau:</strong> Das Formular funktioniert. Der E-Mail-Versand ist erst auf der veröffentlichten Website aktiv.',
      )
      return
    }
    const btn = form.querySelector('[type="submit"]')
    btn?.setAttribute('disabled', '')
    try {
      const res = await fetch(form.action, {
        method: 'POST',
        body: new FormData(form),
        headers: { Accept: 'application/json' },
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.ok) {
        setStatus(form, true, data.message || 'Danke! Deine Nachricht ist angekommen.')
        form.reset()
        if (otherField) otherField.hidden = true
        if (receiptFields) receiptFields.hidden = true
        stamp(form)
      } else {
        const error = data.error === 'captcha' && !captcha?.isConnected ? 'captcha_word' : data.error
        setStatus(form, false, MESSAGES[error] || MESSAGES.send_failed)
        /* Eine ALTCHA-Lösung gilt nur einmal – neue Aufgabe lösen. Bei ungültigen Angaben wurde sie nicht
           geprüft und bleibt gültig. */
        if (data.error !== 'invalid' && captcha?.isConnected) captcha.verify?.()
      }
    } catch {
      setStatus(form, false, MESSAGES.network)
      captcha?.reset?.()
    } finally {
      btn?.removeAttribute('disabled')
    }
  })
}

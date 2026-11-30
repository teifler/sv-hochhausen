<?php
/* =========================================================
   Spamschutz ALTCHA (https://altcha.org) – PHP ≥ 7.4, ohne Abhängigkeiten
   ---------------------------------------------------------
   Gleiches Verfahren wie die offizielle Bibliothek altcha-org/altcha v2
   (PBKDF2/SHA-256, „Deterministic Mode“), die PHP 8.1 und Composer bräuchte.
   1. GET /api/altcha.php gibt eine signierte Aufgabe aus. Der Browser (Widget aus dem
      npm-Paket „altcha“) sucht den Zähler, dessen PBKDF2-Schlüssel mit keyPrefix beginnt.
   2. Das Widget schickt Aufgabe + Lösung als Base64-JSON im Feld „altcha“ mit.
   3. svh_altcha_verify() prüft Signatur (HMAC-SHA-256), Ablaufzeit und Lösung und
      lässt jede Aufgabe nur einmal zu.
   Schlüssel: _altcha-key.php – bei jedem Build neu erzeugt (astro.config.mjs), nie im Repo.
   Direktaufruf ist per .htaccess gesperrt.
   ========================================================= */

declare(strict_types=1);

const SVH_ALTCHA_ALGORITHM = 'PBKDF2/SHA-256';
/* Schwierigkeit: PBKDF2-Runden je Versuch (Doku: 5000) × Zahl der Versuche bis zur Lösung.
   Die Doku empfiehlt 5000–10000 Versuche – im Test (Chromium, 30.11.2026) dauerte das am Desktop 6–12 s,
   auf älteren Handys wäre es ein Vielfaches. 1000–2000 Versuche: etwa 1–2 s am Desktop. */
const SVH_ALTCHA_COST = 5000;
const SVH_ALTCHA_COUNTER_MIN = 1000;
const SVH_ALTCHA_COUNTER_MAX = 2000;
const SVH_ALTCHA_KEY_LENGTH = 32;
/* Gültigkeit einer Aufgabe in Sekunden (Doku: 20 Minuten bis 1 Stunde) */
const SVH_ALTCHA_TTL = 1800;

const SVH_HEX_RE = '/^(?:[0-9a-f]{2})+$/';

function svh_altcha_secret(): string
{
    static $secret = null;
    if ($secret === null) {
        $file = __DIR__ . '/_altcha-key.php';
        $value = is_file($file) ? include $file : '';
        $secret = is_string($value) && strlen($value) >= 32 ? $value : '';
    }
    return $secret;
}

function svh_altcha_hmac(string $data): string
{
    return hash_hmac('sha256', $data, svh_altcha_secret());
}

/* Wie JSON.stringify(sortKeys(parameters)) in altcha-lib – Schlüssel sortiert */
function svh_altcha_canonical(array $params): string
{
    ksort($params, SORT_STRING);
    return (string) json_encode($params, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
}

/* PBKDF2 über Nonce + Zähler (4 Byte, Big Endian) – wie der Worker im Widget */
function svh_altcha_derive(array $params, int $counter): string
{
    return hash_pbkdf2(
        'sha256',
        (string) hex2bin($params['nonce']) . pack('N', $counter),
        (string) hex2bin($params['salt']),
        $params['cost'],
        $params['keyLength'],
        true
    );
}

function svh_altcha_challenge(): array
{
    $params = [
        'algorithm' => SVH_ALTCHA_ALGORITHM,
        'cost' => SVH_ALTCHA_COST,
        'expiresAt' => time() + SVH_ALTCHA_TTL,
        'keyLength' => SVH_ALTCHA_KEY_LENGTH,
        'keyPrefix' => '',
        'nonce' => bin2hex(random_bytes(16)),
        'salt' => bin2hex(random_bytes(16)),
    ];
    $key = svh_altcha_derive($params, random_int(SVH_ALTCHA_COUNTER_MIN, SVH_ALTCHA_COUNTER_MAX));
    $params['keyPrefix'] = bin2hex(substr($key, 0, intdiv(SVH_ALTCHA_KEY_LENGTH, 2)));
    return ['parameters' => $params, 'signature' => svh_altcha_hmac(svh_altcha_canonical($params))];
}

/* Jede Aufgabe nur einmal: Prüfsumme der Signatur bis zum Ablauf im Temp-Verzeichnis merken.
   false = schon benutzt. Fehlt das Verzeichnis, wird ohne Wiederholungsschutz geprüft. */
function svh_altcha_claim(string $signature, int $expiresAt): bool
{
    $dir = rtrim(sys_get_temp_dir(), '/\\') . '/svh-altcha-' . substr(hash('sha256', __DIR__), 0, 12);
    if (!is_dir($dir) && !@mkdir($dir, 0700) && !is_dir($dir)) {
        error_log('[svh-form] ALTCHA: Verzeichnis für benutzte Aufgaben fehlt – ohne Wiederholungsschutz');
        return true;
    }
    $now = time();
    foreach (glob($dir . '/*.used') ?: [] as $old) {
        if ((int) @file_get_contents($old) < $now) {
            @unlink($old);
        }
    }
    $file = $dir . '/' . hash('sha256', $signature) . '.used';
    $handle = @fopen($file, 'x');
    if ($handle === false) {
        if (is_file($file)) {
            return false;
        }
        error_log('[svh-form] ALTCHA: benutzte Aufgabe nicht speicherbar – ohne Wiederholungsschutz');
        return true;
    }
    fwrite($handle, (string) $expiresAt);
    fclose($handle);
    return true;
}

/* Feld „altcha“ prüfen: 'ok' | 'missing' | 'invalid' | 'expired' | 'used' */
function svh_altcha_verify(string $payload): string
{
    if ($payload === '') {
        return 'missing';
    }
    if (svh_altcha_secret() === '') {
        error_log('[svh-form] ALTCHA-Schlüssel fehlt (_altcha-key.php entsteht beim Build)');
        return 'invalid';
    }
    $json = base64_decode($payload, true);
    $data = $json === false ? null : json_decode($json, true);
    $challenge = is_array($data) && is_array($data['challenge'] ?? null) ? $data['challenge'] : [];
    $solution = is_array($data) && is_array($data['solution'] ?? null) ? $data['solution'] : [];
    $params = $challenge['parameters'] ?? null;
    $signature = $challenge['signature'] ?? null;
    $counter = $solution['counter'] ?? null;
    $derivedKey = $solution['derivedKey'] ?? null;
    if (!is_array($params) || !is_string($signature) || !is_int($counter) || !is_string($derivedKey)) {
        return 'invalid';
    }
    if (!hash_equals(svh_altcha_hmac(svh_altcha_canonical($params)), $signature)) {
        return 'invalid';
    }
    /* Ab hier stammen die Parameter nachweislich von diesem Server */
    $expiresAt = $params['expiresAt'] ?? null;
    if (
        ($params['algorithm'] ?? '') !== SVH_ALTCHA_ALGORITHM
        || !is_int($expiresAt)
        || !is_int($params['cost'] ?? null)
        || !is_int($params['keyLength'] ?? null)
        || !preg_match(SVH_HEX_RE, (string) ($params['keyPrefix'] ?? ''))
        || !preg_match(SVH_HEX_RE, (string) ($params['nonce'] ?? ''))
        || !preg_match(SVH_HEX_RE, (string) ($params['salt'] ?? ''))
    ) {
        return 'invalid';
    }
    if ($expiresAt < time()) {
        return 'expired';
    }
    if ($counter < 0 || $counter > 0xFFFFFFFF) {
        return 'invalid';
    }
    $key = svh_altcha_derive($params, $counter);
    $prefix = (string) hex2bin($params['keyPrefix']);
    if (!hash_equals(bin2hex($key), strtolower($derivedKey)) || strncmp($key, $prefix, strlen($prefix)) !== 0) {
        return 'invalid';
    }
    return svh_altcha_claim($signature, $expiresAt) ? 'ok' : 'used';
}

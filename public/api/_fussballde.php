<?php
/* =========================================================
   fussball.de: Tabelle + Spielplan auf dem Webspace lesen (PHP ≥ 7.4)
   ---------------------------------------------------------
   Gleiche Logik wie src/lib/fussballde.js (Build). fussball.de hat
   keine offizielle API – gelesen werden die HTML-Abschnitte, die die
   Teamseite selbst nachlädt. Ergebnisse sind dort per Schrift
   verschleiert und werden bewusst NICHT ausgewertet.
   Zwischenspeicher im Temp-Verzeichnis (10 min), bei Fehlern gilt
   der letzte gute Stand – je Team und Teil (Tabelle, Spielplan) mit
   Abrufzeit, höchstens 7 Tage. Ist das Temp-Verzeichnis nicht
   nutzbar, wird ohne Zwischenspeicher abgerufen (Hinweis im
   PHP-Fehlerlog). Direktaufruf per .htaccess gesperrt.

   Test-Hook: Umgebungsvariable SVH_FBDE_SOURCE = Ordner mit
   table.html und matchplan.html → kein Abruf aus dem Netz (E2E).
   ========================================================= */

declare(strict_types=1);

const SVH_FBDE_TTL = 600;        /* Sekunden bis zum nächsten Abruf */
const SVH_FBDE_RETRY = 120;      /* nach einem Fehler frühestens wieder */
const SVH_FBDE_MAX_AGE = 604800; /* älterer Stand (7 Tage) gilt als nicht verfügbar */
const SVH_FBDE_BASE = 'https://www.fussball.de';

function svh_fbde_table_url(string $teamId): string
{
    return SVH_FBDE_BASE . '/ajax.team.table/-/team-id/' . rawurlencode($teamId);
}

function svh_fbde_matchplan_url(string $teamId): string
{
    return SVH_FBDE_BASE . '/ajax.team.matchplan/-/mime-type/HTML/mode/PAGE/prev-season-allowed/false/show-filter/false'
        . '/team-id/' . rawurlencode($teamId) . '/max/50/offset/0';
}

/* HTML-Text → einfacher Text (Entities, Null-Breite-Leerzeichen, Schrift-Platzhalter, Leerraum) */
function svh_fbde_text(string $html): string
{
    $s = html_entity_decode(strip_tags(str_replace('<', ' <', $html)), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $s = (string) preg_replace('/[\x{200B}-\x{200D}\x{FEFF}\x{E000}-\x{F8FF}]/u', '', $s);
    $s = (string) preg_replace('/[\s\x{00A0}]+/u', ' ', $s);
    return trim($s);
}

/** @return string[] */
function svh_fbde_rows(string $html): array
{
    preg_match_all('#<tr\b[\s\S]*?</tr>#i', $html, $m);
    return $m[0];
}

/** @return array<int, array{attrs: string, html: string}> */
function svh_fbde_cells(string $row): array
{
    preg_match_all('#<td\b([^>]*)>([\s\S]*?)</td>#i', $row, $m, PREG_SET_ORDER);
    return array_map(static fn ($c) => ['attrs' => $c[1], 'html' => $c[2]], $m);
}

function svh_fbde_team_id(string $html): ?string
{
    return preg_match('#team-id/([A-Z0-9]+)#', $html, $m) ? $m[1] : null;
}

function svh_fbde_club_name(string $html): string
{
    return preg_match('#class="club-name"[^>]*>([\s\S]*?)</div>#', $html, $m) ? svh_fbde_text($m[1]) : '';
}

/* Tabelle: alle Zeilen + eigener Stand – oder null */
function svh_fbde_parse_table(string $html, string $teamId, string $asOf): ?array
{
    $table = [];
    $lastRank = null;
    foreach (svh_fbde_rows($html) as $row) {
        $td = svh_fbde_cells($row);
        $clubIndex = null;
        $rankCell = null;
        foreach ($td as $i => $c) {
            if ($clubIndex === null && strpos($c['attrs'], 'column-club') !== false) {
                $clubIndex = $i;
            }
            if ($rankCell === null && strpos($c['attrs'], 'column-rank') !== false) {
                $rankCell = $c;
            }
        }
        if ($clubIndex === null) {
            continue;
        }
        $rank = ($rankCell === null ? 0 : (int) svh_fbde_text($rankCell['html'])) ?: $lastRank;
        $lastRank = $rank;
        $rest = array_map(static fn ($c) => svh_fbde_text($c['html']), array_slice($td, $clubIndex + 1));
        if (count($rest) < 7 || $rank === null) {
            continue;
        }
        [$games, $won, $drawn, $lost, $goals, , $points] = $rest;
        $goals = (string) preg_replace('/\s*:\s*/', ':', $goals);
        $name = svh_fbde_club_name($td[$clubIndex]['html']);
        $numbers = [$games, $won, $drawn, $lost, $points];
        if ($name === '' || !preg_match('/^\d+:\d+$/', $goals) || preg_grep('/^-?\d+$/', $numbers, PREG_GREP_INVERT)) {
            continue;
        }
        $table[] = [
            'rank' => $rank,
            'name' => $name,
            'teamId' => svh_fbde_team_id($td[$clubIndex]['html']),
            'games' => (int) $games,
            'won' => (int) $won,
            'drawn' => (int) $drawn,
            'lost' => (int) $lost,
            'goals' => $goals,
            'points' => (int) $points,
        ];
    }
    foreach ($table as $t) {
        if ($t['teamId'] === $teamId) {
            $standing = ['asOf' => $asOf];
            foreach (['rank', 'points', 'games', 'won', 'drawn', 'lost', 'goals'] as $k) {
                $standing[$k] = $t[$k];
            }
            return ['standing' => $standing, 'table' => $table];
        }
    }
    return null;
}

/* Spielplan: Spiele des eigenen Teams (ohne „spielfrei“) – oder null */
function svh_fbde_parse_matchplan(string $html, string $teamId, string $team): ?array
{
    $provisional = stripos(svh_fbde_text($html), 'vorläufige Spiele') !== false;
    $fixtures = [];
    $head = null;
    foreach (svh_fbde_rows($html) as $row) {
        if (strpos($row, 'row-headline') !== false) {
            $head = null;
            $re = '/(\d{1,2})\.(\d{1,2})\.(\d{4})\s*-\s*(?:(\d{1,2}):(\d{2}))?\s*Uhr\s*\|\s*(.*)$/u';
            if (preg_match($re, svh_fbde_text($row), $m)) {
                $head = [
                    'date' => sprintf('%s-%02d-%02d', $m[3], $m[2], $m[1]),
                    'time' => ($m[4] ?? '') !== '' ? sprintf('%02d:%s', $m[4], $m[5]) : null,
                    'competition' => trim($m[6]),
                ];
            }
            continue;
        }
        $clubs = array_values(array_filter(
            svh_fbde_cells($row),
            static fn ($c) => strpos($c['attrs'], 'column-club') !== false
        ));
        if ($head === null || count($clubs) !== 2) {
            continue;
        }
        $home = ['name' => svh_fbde_club_name($clubs[0]['html']), 'id' => svh_fbde_team_id($clubs[0]['html'])];
        $away = ['name' => svh_fbde_club_name($clubs[1]['html']), 'id' => svh_fbde_team_id($clubs[1]['html'])];
        if ($home['name'] === '' || $away['name'] === '' || ($home['id'] !== $teamId && $away['id'] !== $teamId)) {
            continue;
        }
        $fixture = ['team' => $team, 'date' => $head['date']];
        if ($head['time'] !== null) {
            $fixture['time'] = $head['time'];
        }
        $fixture += [
            'home' => $home['name'],
            'away' => $away['name'],
            'isHome' => $home['id'] === $teamId,
            'competition' => $head['competition'],
            'provisional' => $provisional,
        ];
        if (preg_match('#href="(https://www\.fussball\.de/spiel/[^"]+)"#', $row, $u)) {
            $fixture['url'] = $u[1];
        }
        $fixtures[] = $fixture;
        $head = null;
    }
    return $fixtures ?: null;
}

/* HTML holen (curl, sonst file_get_contents) – oder null */
function svh_fbde_fetch(string $url, string $kind): ?string
{
    $source = getenv('SVH_FBDE_SOURCE');
    if (is_string($source) && $source !== '') {
        $raw = @file_get_contents(rtrim($source, '/') . '/' . $kind . '.html');
        return $raw === false ? null : $raw;
    }
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 3,
            CURLOPT_CONNECTTIMEOUT => 4,
            CURLOPT_TIMEOUT => 8,
            CURLOPT_USERAGENT => 'svh-website',
        ]);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        if (PHP_VERSION_ID < 80000) {
            curl_close($ch); /* ab PHP 8 überflüssig, ab 8.5 veraltet */
        }
        return is_string($body) && $status === 200 ? $body : null;
    }
    $ctx = stream_context_create(['http' => ['timeout' => 8, 'user_agent' => 'svh-website', 'ignore_errors' => false]]);
    $body = @file_get_contents($url, false, $ctx);
    return $body === false ? null : $body;
}

/* Datei für den Zwischenspeicher – oder null, wenn das Temp-Verzeichnis nicht nutzbar ist */
function svh_fbde_cache_file(): ?string
{
    $key = __DIR__ . '|' . (string) getenv('SVH_FBDE_SOURCE');
    $dir = rtrim(sys_get_temp_dir(), '/\\') . '/svh-fbde-' . substr(hash('sha256', $key), 0, 12);
    if (!@is_dir($dir) && !@mkdir($dir, 0700) && !@is_dir($dir)) {
        return null;
    }
    /* Geteiltes /tmp: nur ein eigenes, echtes Verzeichnis ohne Links nutzen (sonst könnte ein
       anderes Konto auf dem Server den Zwischenspeicher vorgeben) */
    $uid = function_exists('posix_geteuid') ? posix_geteuid() : getmyuid();
    $file = $dir . '/data.json';
    foreach ([$dir, $file, $file . '.lock'] as $path) {
        if (@is_link($path)) {
            return null;
        }
    }
    if (@fileowner($dir) !== $uid || (@fileperms($dir) & 0077) !== 0) {
        return null;
    }
    return @is_writable($dir) ? $file : null;
}

/** Gespeicherter Stand: ['nextCheck' => int, 'lastError' => ?string, 'teams' => array] – oder null */
function svh_fbde_read(string $file): ?array
{
    if (!@is_file($file)) {
        return null;
    }
    $record = json_decode((string) @file_get_contents($file), true);
    return is_array($record) && is_array($record['teams'] ?? null) ? $record : null;
}

function svh_fbde_write(string $file, array $record): void
{
    $json = json_encode($record, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    if ($json === false) {
        error_log('[svh-fbde] Zwischenspeicher nicht kodierbar: ' . json_last_error_msg());
        return;
    }
    $tmp = $file . '.' . getmypid() . '.tmp';
    if (@file_put_contents($tmp, $json) === false || !@rename($tmp, $file)) {
        @unlink($tmp);
        error_log('[svh-fbde] Zwischenspeicher nicht schreibbar');
    }
}

/**
 * Konfigurierte Teams als id => teamId (ungültige Einträge fallen weg).
 * @param array<int, mixed> $teams
 * @return array<string, string>
 */
function svh_fbde_teams(array $teams): array
{
    $out = [];
    foreach ($teams as $t) {
        $id = is_array($t) ? (string) ($t['id'] ?? '') : '';
        $teamId = is_array($t) ? (string) ($t['teamId'] ?? '') : '';
        if ($id !== '' && $teamId !== '') {
            $out[$id] = $teamId;
        }
    }
    return $out;
}

/**
 * Neu abrufen. Jeder Teil (Tabelle, Spielplan) bekommt nur bei Erfolg eine neue Abrufzeit
 * (tableAt, fixturesAt); sonst bleibt der alte Teil. Einträge einer anderen Team-ID (neue Saison)
 * werden verworfen. Fehler landen nur bei einer Änderung im Log (lastError), nicht bei jedem Versuch.
 * @param array<string, string> $teams
 */
function svh_fbde_refresh(array $teams, ?array $cached, int $now): array
{
    $asOf = (new DateTime('now', new DateTimeZone('Europe/Berlin')))->format('Y-m-d');
    $at = gmdate('c', $now);
    $out = [];
    $errors = [];
    foreach ($teams as $id => $teamId) {
        $id = (string) $id; /* numerische Schlüssel macht PHP zu int (strict_types) */
        $entry = $cached['teams'][$id] ?? null;
        if (!is_array($entry) || ($entry['teamId'] ?? null) !== $teamId) {
            $entry = ['teamId' => $teamId];
        }
        $html = svh_fbde_fetch(svh_fbde_table_url($teamId), 'table');
        $parsed = $html === null ? null : svh_fbde_parse_table($html, $teamId, $asOf);
        if ($parsed !== null) {
            $entry = ['tableAt' => $at, 'standing' => $parsed['standing'], 'table' => $parsed['table']] + $entry;
        } else {
            $errors[] = 'Tabelle ' . $id;
        }
        $html = svh_fbde_fetch(svh_fbde_matchplan_url($teamId), 'matchplan');
        $fixtures = $html === null ? null : svh_fbde_parse_matchplan($html, $teamId, $id);
        if ($fixtures !== null) {
            $entry = ['fixturesAt' => $at, 'fixtures' => $fixtures] + $entry;
        } else {
            $errors[] = 'Spielplan ' . $id;
        }
        $out[$id] = $entry;
    }
    $error = $errors ? implode(', ', $errors) : null;
    $lastError = $cached['lastError'] ?? null;
    if ($error !== null && $error !== $lastError) {
        error_log('[svh-fbde] nicht geladen/erkannt: ' . $error . ' – letzter Stand bleibt (höchstens 7 Tage)');
    } elseif ($error === null && $lastError !== null) {
        error_log('[svh-fbde] fussball.de wieder erreichbar');
    }
    return ['nextCheck' => $now + ($error === null ? SVH_FBDE_TTL : SVH_FBDE_RETRY), 'lastError' => $error, 'teams' => $out];
}

function svh_fbde_recent($at, int $now): bool
{
    $t = is_string($at) ? strtotime($at) : false;
    return $t !== false && $now - $t <= SVH_FBDE_MAX_AGE;
}

/**
 * Für die Ausgabe: je Team nur Teile, die höchstens 7 Tage alt sind – oder null, wenn nichts bleibt.
 * @param array<string, string> $teams
 */
function svh_fbde_public(array $record, array $teams, int $now): ?array
{
    $out = [];
    foreach ($teams as $id => $teamId) {
        $entry = $record['teams'][$id] ?? null;
        if (!is_array($entry) || ($entry['teamId'] ?? null) !== $teamId) {
            continue;
        }
        $team = [];
        if (svh_fbde_recent($entry['tableAt'] ?? null, $now) && isset($entry['standing'], $entry['table'])) {
            $team += ['tableAt' => $entry['tableAt'], 'standing' => $entry['standing'], 'table' => $entry['table']];
        }
        if (svh_fbde_recent($entry['fixturesAt'] ?? null, $now) && isset($entry['fixtures'])) {
            $team += ['fixturesAt' => $entry['fixturesAt'], 'fixtures' => $entry['fixtures']];
        }
        if ($team) {
            $out[$id] = $team;
        }
    }
    return $out ?: null;
}

/**
 * Aktuelle Daten (['teams' => …]): aus dem Zwischenspeicher oder frisch von fussball.de – oder null.
 * @param array<int, mixed> $teams Einträge aus config.json → fussballde.teams
 */
function svh_fbde_data(array $teams): ?array
{
    $teams = svh_fbde_teams($teams);
    if (!$teams) {
        return null;
    }
    $now = time();
    $file = svh_fbde_cache_file();
    if ($file === null) {
        error_log('[svh-fbde] Temp-Verzeichnis nicht nutzbar – Abruf ohne Zwischenspeicher');
        $result = svh_fbde_public(svh_fbde_refresh($teams, null, $now), $teams, $now);
        return $result === null ? null : ['teams' => $result];
    }

    $cached = svh_fbde_read($file);
    if ($cached !== null && ($cached['nextCheck'] ?? 0) > $now) {
        $result = svh_fbde_public($cached, $teams, $now);
        return $result === null ? null : ['teams' => $result];
    }

    /* Nur ein Aufruf gleichzeitig holt neu. Mit Zwischenspeicher bekommen die anderen sofort den
       alten Stand; ohne warten sie auf den ersten Abruf und lesen danach dessen Ergebnis. */
    $lock = @fopen($file . '.lock', 'c');
    $locked = $lock !== false && flock($lock, $cached === null ? LOCK_EX : LOCK_EX | LOCK_NB);
    if (!$locked) {
        if ($lock !== false) {
            fclose($lock);
        }
        if ($cached === null) {
            error_log('[svh-fbde] Sperrdatei im Temp-Verzeichnis nicht nutzbar – Abruf ohne Zwischenspeicher');
            $cached = svh_fbde_refresh($teams, null, $now);
        }
        $result = svh_fbde_public($cached, $teams, $now);
        return $result === null ? null : ['teams' => $result];
    }

    /* Ein anderer Aufruf kann gerade neu geholt haben */
    $now = time();
    $record = svh_fbde_read($file);
    if ($record === null || ($record['nextCheck'] ?? 0) <= $now) {
        $record = svh_fbde_refresh($teams, $record, $now);
        svh_fbde_write($file, $record);
    }
    flock($lock, LOCK_UN);
    fclose($lock);
    $result = svh_fbde_public($record, $teams, $now);
    return $result === null ? null : ['teams' => $result];
}

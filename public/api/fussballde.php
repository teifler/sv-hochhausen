<?php
/* GET /api/fussballde.php – Tabelle + Spielplan von fussball.de (JSON, in der Regel höchstens 10 min alt).
   Die Fußballseite lädt das nach dem Seitenaufbau und ersetzt damit die Werte vom letzten Build, wenn
   die Tabelle hier neuer ist (tableAt). Besucher fragen nur den eigenen Webspace an, nie fussball.de
   selbst (Datenschutz). Antwortet immer mit 200 – ohne Daten {ok: false}, damit der Browser keinen
   Ladefehler in die Konsole schreibt. */

declare(strict_types=1);
ini_set('display_errors', '0'); /* Warnungen dürfen das JSON nie verderben */
require __DIR__ . '/_fussballde.php';

header('X-Robots-Tag: noindex');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    http_response_code(405);
    header('Allow: GET');
    echo json_encode(['ok' => false, 'error' => 'method_not_allowed']);
    exit;
}

$raw = @file_get_contents(__DIR__ . '/config.json');
$config = $raw === false ? [] : (json_decode($raw, true) ?: []);
$teams = $config['fussballde']['teams'] ?? [];

$data = is_array($teams) && $teams ? svh_fbde_data($teams) : null;
$json = $data === null
    ? false
    : json_encode(['ok' => true] + $data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
echo $json === false ? json_encode(['ok' => false, 'error' => 'unavailable']) : $json;

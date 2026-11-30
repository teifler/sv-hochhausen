<?php
/* GET /api/altcha.php – neue Spamschutz-Aufgabe für das ALTCHA-Widget in den Formularen (JSON) */

declare(strict_types=1);
require __DIR__ . '/_altcha.php';

header('Cache-Control: no-store');
header('X-Robots-Tag: noindex');
header('Content-Type: application/json; charset=utf-8');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    http_response_code(405);
    header('Allow: GET');
    echo json_encode(['error' => 'method_not_allowed']);
    exit;
}
if (svh_altcha_secret() === '') {
    error_log('[svh-form] ALTCHA-Schlüssel fehlt (_altcha-key.php entsteht beim Build)');
    http_response_code(503);
    echo json_encode(['error' => 'not_configured']);
    exit;
}

echo json_encode(svh_altcha_challenge(), JSON_UNESCAPED_SLASHES);

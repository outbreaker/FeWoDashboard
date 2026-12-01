<?php
declare(strict_types=1);

$bootstrap = getenv('FEWODASHBOARD_API_BOOTSTRAP') ?: __DIR__ . '/../public/api/bootstrap.php';
require_once $bootstrap;
require_once dirname($bootstrap) . '/tenant_helpers.php';

$db = database();
$email = 'demo@fewodashboard.local';
$existing = $db->prepare('SELECT id FROM users WHERE email = ?');
$existing->execute([$email]);
if ($existing->fetchColumn()) {
    exit(0);
}

$db->beginTransaction();
try {
    $user = $db->prepare('INSERT INTO users (email, password_hash, name, role, account_status, can_create_properties, email_verified_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)');
    $user->execute([$email, password_hash('DemoPass1234!', PASSWORD_DEFAULT), 'Demo Gastgeber', 'user', 'active', 1]);
    $userId = (int)$db->lastInsertId();
    $tenantId = create_tenant($db, $userId, 'Demo');

    $property = $db->prepare('INSERT INTO properties (user_id, tenant_id, name, address, purchase_price, purchase_date, living_area, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    $property->execute([$userId, $tenantId, 'Dünenblick', 'Strandweg 12, 18586 Sellin', 289000, '2021-06-15', 78, 'Helle Ferienwohnung nahe der Ostsee.']);
    $propertyId = (int)$db->lastInsertId();

    $transaction = $db->prepare('INSERT INTO transactions (user_id, property_id, kind, category, amount, transaction_date, description) VALUES (?, ?, ?, ?, ?, ?, ?)');
    $transaction->execute([$userId, $propertyId, 'income', 'Airbnb', 845, date('Y-m-05'), 'Beispielbuchung']);
    $transaction->execute([$userId, $propertyId, 'expense', 'Reinigung', 75, date('Y-m-06'), 'Endreinigung']);
    $db->commit();
} catch (Throwable $error) {
    $db->rollBack();
    throw $error;
}

<?php
declare(strict_types=1);

function handle_recurring_expense_routes(string $path, string $method, PDO $db, array $user, int $userId, string $visiblePropertySql, callable $queryInt, callable $readBody): void
{
    if ($path === '/recurring-expenses' && $method === 'GET') {
        $propertyId = $queryInt('property_id') ?: null;
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $query = "SELECT r.id, r.property_id, p.name AS property_name, r.category, r.amount, r.description, r.interval_months, r.interval_type, r.weekday, r.start_date, r.end_date FROM recurring_expenses r JOIN properties p ON p.id = r.property_id WHERE r.active = 1 AND r.property_id IN ({$visiblePropertySql})";
        $params = [];
        if ($propertyId !== null) {
            $query .= ' AND r.property_id = ?';
            $params[] = $propertyId;
        }
        $query .= ' ORDER BY p.name, r.category';
        $statement = $db->prepare($query);
        $statement->execute($params);
        respond(['recurring_expenses' => $statement->fetchAll()]);
    }
    $updatingRecurringExpense = preg_match('#^/recurring-expenses/(\\d+)$#', $path, $recurringMatches) === 1 && $method === 'PUT';
    if (($path === '/recurring-expenses' && $method === 'POST') || $updatingRecurringExpense) {
        $input = $readBody();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $category = trim((string)($input['category'] ?? ''));
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $description = trim((string)($input['description'] ?? ''));
        $intervalType = $input['interval_type'] ?? 'monthly';
        $weekly = $intervalType === 'weekly';
        $interval = $weekly ? 1 : filter_var($input['interval_months'] ?? null, FILTER_VALIDATE_INT);
        $weekday = $weekly ? filter_var($input['weekday'] ?? null, FILTER_VALIDATE_INT) : null;
        $startDate = $input['start_date'] ?? '';
        $endDate = $input['end_date'] ?? null;
        if (!$propertyId || $category === '' || mb_strlen($category) > 80 || $amount === false || $amount <= 0
            || mb_strlen($description) > 500 || !in_array($intervalType, ['monthly', 'weekly'], true)
            || $interval === false || $interval < 1 || $interval > 65535
            || ($weekly && ($weekday === false || $weekday < 1 || $weekday > 7))
            || !valid_date($startDate) || ($endDate !== null && $endDate !== '' && (!valid_date($endDate) || $endDate < $startDate))) {
            respond(['error' => 'Bitte prüfen Sie Kategorie, Betrag, Intervall und Zeitraum der regelmäßigen Ausgabe.'], 422);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        if ($updatingRecurringExpense) {
            $recurringId = (int)$recurringMatches[1];
            $lookup = $db->prepare('SELECT property_id FROM recurring_expenses WHERE id = ? AND active = 1');
            $lookup->execute([$recurringId]);
            $existingPropertyId = $lookup->fetchColumn();
            if ($existingPropertyId === false) {
                respond(['error' => 'Regelmäßige Ausgabe nicht gefunden.'], 404);
            }
            require_property_access($db, $user, (int)$existingPropertyId, 'edit');
            $update = $db->prepare('UPDATE recurring_expenses SET property_id = ?, category = ?, amount = ?, description = ?, interval_months = ?, interval_type = ?, weekday = ?, start_date = ?, end_date = ? WHERE id = ? AND active = 1');
            $update->execute([$propertyId, $category, $amount, $description, $interval, $intervalType, $weekday, $startDate, $endDate ?: null, $recurringId]);
            respond(['ok' => true]);
        }
        $insert = $db->prepare('INSERT INTO recurring_expenses (user_id, property_id, category, amount, description, interval_months, interval_type, weekday, start_date, end_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        $insert->execute([$userId, $propertyId, $category, $amount, $description, $interval, $intervalType, $weekday, $startDate, $endDate ?: null]);
        respond(['id' => (int)$db->lastInsertId()], 201);
    }

    if (preg_match('#^/recurring-expenses/(\\d+)$#', $path, $recurringMatches) === 1 && $method === 'DELETE') {
        $recurringId = (int)$recurringMatches[1];
        $lookup = $db->prepare('SELECT property_id FROM recurring_expenses WHERE id = ? AND active = 1');
        $lookup->execute([$recurringId]);
        $propertyId = $lookup->fetchColumn();
        if ($propertyId === false) {
            respond(['error' => 'Regelmäßige Ausgabe nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $delete = $db->prepare('UPDATE recurring_expenses SET active = 0 WHERE id = ?');
        $delete->execute([$recurringId]);
        respond(['ok' => true]);
    }
}

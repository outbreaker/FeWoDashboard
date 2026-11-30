<?php
declare(strict_types=1);

function handle_loan_routes(string $path, string $method, PDO $db, array $user, int $userId, string $visiblePropertySql, callable $queryInt, callable $readBody): void
{
    if ($path === '/loans' && $method === 'GET') {
        $propertyId = $queryInt('property_id') ?: null;
        if ($propertyId !== null) {
            require_property_access($db, $user, $propertyId);
        }
        $query = "SELECT l.id, l.property_id, p.name AS property_name, l.bank, l.principal, l.interest_rate, l.repayment_rate, l.term_months, l.monthly_payment, l.start_date, l.closed_on, l.close_reason FROM loans l JOIN properties p ON p.id = l.property_id WHERE l.property_id IN ({$visiblePropertySql})";
        $params = [];
        if ($propertyId !== null) {
            $query .= ' AND l.property_id = ?';
            $params[] = $propertyId;
        }
        $query .= ' ORDER BY l.start_date DESC';
        $statement = $db->prepare($query);
        $statement->execute($params);
        $loans = $statement->fetchAll();
        $extra = $db->prepare('SELECT id, payment_date, amount FROM loan_extra_payments WHERE loan_id = ? ORDER BY payment_date');
        foreach ($loans as &$loan) {
            $extra->execute([(int)$loan['id']]);
            $loan['extra_payments'] = $extra->fetchAll();
            $loan = build_loan_schedule($loan);
        }
        unset($loan);
        respond(['loans' => $loans]);
    }
    if ($path === '/loans' && $method === 'POST') {
        $input = $readBody();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $errors = [];
        $values = loan_input_values($input, $errors);
        if (!$propertyId) {
            $errors['property_id'] = 'Bitte eine Ferienwohnung auswählen.';
        }
        if ($errors !== []) {
            respond(['error' => 'Bitte prüfen Sie die markierten Kreditangaben.', 'fields' => $errors], 422);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $insert = $db->prepare('INSERT INTO loans (user_id, property_id, bank, principal, interest_rate, repayment_rate, term_months, monthly_payment, start_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
        $insert->execute([$userId, $propertyId, ...array_values($values)]);
        respond(['id' => (int)$db->lastInsertId()], 201);
    }

    if (preg_match('#^/loans/(\d+)$#', $path, $loanMatches) === 1 && $method === 'PUT') {
        $loanId = (int)$loanMatches[1];
        $lookup = $db->prepare('SELECT property_id, closed_on FROM loans WHERE id = ?');
        $lookup->execute([$loanId]);
        $loan = $lookup->fetch();
        if ($loan === false) {
            respond(['error' => 'Kredit nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$loan['property_id'], 'edit');
        if ($loan['closed_on'] !== null) {
            respond(['error' => 'Ein beendeter Kredit kann nicht bearbeitet werden.'], 409);
        }
        $errors = [];
        $values = loan_input_values($readBody(), $errors);
        if ($errors !== []) {
            respond(['error' => 'Bitte prüfen Sie die markierten Kreditangaben.', 'fields' => $errors], 422);
        }
        $update = $db->prepare('UPDATE loans SET bank = ?, principal = ?, interest_rate = ?, repayment_rate = ?, term_months = ?, monthly_payment = ?, start_date = ? WHERE id = ?');
        $update->execute([...array_values($values), $loanId]);
        respond(['ok' => true]);
    }

    if (preg_match('#^/loans/(\d+)/close$#', $path, $loanMatches) === 1 && $method === 'POST') {
        $loanId = (int)$loanMatches[1];
        $lookup = $db->prepare('SELECT property_id, start_date, closed_on FROM loans WHERE id = ?');
        $lookup->execute([$loanId]);
        $loan = $lookup->fetch();
        if ($loan === false) {
            respond(['error' => 'Kredit nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$loan['property_id'], 'edit');
        if ($loan['closed_on'] !== null) {
            respond(['error' => 'Der Kredit wurde bereits beendet.'], 409);
        }
        $input = $readBody();
        $date = $input['closed_on'] ?? '';
        $reason = $input['close_reason'] ?? '';
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        if (!valid_date($date) || ($loan['start_date'] !== null && $date < $loan['start_date']) || !in_array($reason, ['special_cancellation', 'refinancing'], true)
            || $amount === false || $amount <= 0) {
            respond(['error' => 'Bitte prüfen Sie Beendigungsdatum, Ablösebetrag und Beendigungsgrund.'], 422);
        }
        $db->beginTransaction();
        try {
            $payment = $db->prepare('INSERT INTO loan_extra_payments (user_id, loan_id, payment_date, amount) VALUES (?, ?, ?, ?)');
            $payment->execute([$userId, $loanId, $date, $amount]);
            $close = $db->prepare('UPDATE loans SET closed_on = ?, close_reason = ? WHERE id = ? AND closed_on IS NULL');
            $close->execute([$date, $reason, $loanId]);
            if ($close->rowCount() !== 1) {
                $db->rollBack();
                respond(['error' => 'Der Kredit wurde bereits beendet.'], 409);
            }
            $db->commit();
        } catch (Throwable $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $error;
        }
        respond(['ok' => true]);
    }

    if (preg_match('#^/loans/(\d+)$#', $path, $loanMatches) === 1 && $method === 'DELETE') {
        $loanId = (int)$loanMatches[1];
        $lookup = $db->prepare('SELECT property_id FROM loans WHERE id = ?');
        $lookup->execute([$loanId]);
        $propertyId = $lookup->fetchColumn();
        if ($propertyId === false) {
            respond(['error' => 'Kredit nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        $delete = $db->prepare('DELETE FROM loans WHERE id = ?');
        $delete->execute([$loanId]);
        respond(['ok' => true]);
    }

    if (preg_match('#^/loans/(\d+)/extra-payments$#', $path, $matches) === 1 && $method === 'POST') {
        $loanId = (int)$matches[1];
        $input = $readBody();
        $date = $input['payment_date'] ?? '';
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        if (!valid_date($date) || $amount === false || $amount <= 0) {
            respond(['error' => 'Bitte prüfen Sie Datum und Sondertilgungsbetrag.'], 422);
        }
        $loan = $db->prepare('SELECT property_id, closed_on FROM loans WHERE id = ?');
        $loan->execute([$loanId]);
        $loanRow = $loan->fetch();
        if ($loanRow === false) {
            respond(['error' => 'Kredit nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$loanRow['property_id'], 'edit');
        if ($loanRow['closed_on'] !== null) {
            respond(['error' => 'Für einen beendeten Kredit können keine Sondertilgungen erfasst werden.'], 409);
        }
        $insert = $db->prepare('INSERT INTO loan_extra_payments (user_id, loan_id, payment_date, amount) VALUES (?, ?, ?, ?)');
        $insert->execute([$userId, $loanId, $date, $amount]);
        respond(['id' => (int)$db->lastInsertId()], 201);
    }

    if (preg_match('#^/loans/(\d+)/extra-payments/(\d+)$#', $path, $matches) === 1 && in_array($method, ['PUT', 'DELETE'], true)) {
        $loanId = (int)$matches[1];
        $paymentId = (int)$matches[2];
        if ($method === 'PUT') {
            $input = $readBody();
            $date = $input['payment_date'] ?? '';
            $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
            if (!valid_date($date) || $amount === false || $amount <= 0) {
                respond(['error' => 'Bitte prüfen Sie Datum und Sondertilgungsbetrag.'], 422);
            }
        }
        $lookup = $db->prepare('SELECT l.property_id FROM loans l JOIN loan_extra_payments p ON p.loan_id = l.id WHERE l.id = ? AND p.id = ?');
        $lookup->execute([$loanId, $paymentId]);
        $propertyId = $lookup->fetchColumn();
        if ($propertyId === false) {
            respond(['error' => 'Sondertilgung nicht gefunden.'], 404);
        }
        require_property_access($db, $user, (int)$propertyId, 'edit');
        if ($method === 'PUT') {
            $update = $db->prepare('UPDATE loan_extra_payments SET payment_date = ?, amount = ? WHERE id = ? AND loan_id = ?');
            $update->execute([$date, $amount, $paymentId, $loanId]);
        } else {
            $delete = $db->prepare('DELETE FROM loan_extra_payments WHERE id = ? AND loan_id = ?');
            $delete->execute([$paymentId, $loanId]);
        }
        respond(['ok' => true]);
    }
}

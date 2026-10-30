<?php
declare(strict_types=1);

require __DIR__ . '/bootstrap.php';

header_remove('X-Powered-By');
ini_set('session.use_strict_mode', '1');
ini_set('session.cookie_httponly', '1');
ini_set('session.cookie_samesite', 'Strict');
session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => getenv('APP_ENV') === 'production' || (isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
    'httponly' => true,
    'samesite' => 'Strict',
]);
session_start();

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$path = preg_replace('#^/api#', '', $path);
$path = rtrim($path, '/') ?: '/';

if ($path === '/session' && $method === 'GET') {
    $_SESSION['csrf'] ??= bin2hex(random_bytes(32));
    respond(['csrf' => $_SESSION['csrf'], 'user' => $_SESSION['user'] ?? null]);
}

if (in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
    require_csrf();
}

try {
    $db = database();

    if ($path === '/register' && $method === 'POST') {
        $input = request_data();
        $name = trim((string)($input['name'] ?? ''));
        $email = strtolower(trim((string)($input['email'] ?? '')));
        $password = (string)($input['password'] ?? '');
        if ($name === '' || mb_strlen($name) > 120 || !filter_var($email, FILTER_VALIDATE_EMAIL)
            || strlen($password) < 12 || strlen($password) > 200) {
            respond(['error' => 'Bitte geben Sie einen Namen, eine gültige E-Mail-Adresse und ein Passwort mit mindestens 12 Zeichen ein.'], 422);
        }
        try {
            $statement = $db->prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)');
            $statement->execute([$name, $email, password_hash($password, PASSWORD_DEFAULT)]);
        } catch (PDOException $error) {
            if ($error->getCode() === '23000') {
                respond(['error' => 'Für diese E-Mail-Adresse besteht bereits ein Konto.'], 409);
            }
            throw $error;
        }
        session_regenerate_id(true);
        $_SESSION['user'] = ['id' => (int)$db->lastInsertId(), 'name' => $name, 'email' => $email, 'role' => 'user'];
        respond(['user' => $_SESSION['user']], 201);
    }

    if ($path === '/login' && $method === 'POST') {
        $input = request_data();
        $email = strtolower(trim((string)($input['email'] ?? '')));
        $statement = $db->prepare('SELECT id, name, email, password_hash, role FROM users WHERE email = ?');
        $statement->execute([$email]);
        $user = $statement->fetch();
        if (!$user || !password_verify((string)($input['password'] ?? ''), $user['password_hash'])) {
            respond(['error' => 'E-Mail-Adresse oder Passwort ist nicht korrekt.'], 401);
        }
        session_regenerate_id(true);
        unset($user['password_hash']);
        $user['id'] = (int)$user['id'];
        $_SESSION['user'] = $user;
        respond(['user' => $user]);
    }

    if ($path === '/logout' && $method === 'POST') {
        $_SESSION = [];
        session_destroy();
        respond(['ok' => true]);
    }

    $user = require_user();
    $userId = (int)$user['id'];

    if ($path === '/properties' && $method === 'GET') {
        $statement = $db->prepare('SELECT id, name, address, purchase_price, purchase_date, living_area, description, active, inventory_price, building_share, land_share, depreciation_rate FROM properties WHERE user_id = ? ORDER BY created_at');
        $statement->execute([$userId]);
        respond(['properties' => $statement->fetchAll()]);
    }

    if ($path === '/properties' && $method === 'POST') {
        $input = request_data();
        $name = trim((string)($input['name'] ?? ''));
        $address = trim((string)($input['address'] ?? ''));
        $price = filter_var($input['purchase_price'] ?? 0, FILTER_VALIDATE_FLOAT);
        $purchaseDate = $input['purchase_date'] ?? null;
        if ($name === '' || mb_strlen($name) > 160 || mb_strlen($address) > 255 || $price === false || $price < 0
            || ($purchaseDate !== null && $purchaseDate !== '' && !valid_date($purchaseDate))) {
            respond(['error' => 'Bitte prüfen Sie Name, Adresse, Kaufpreis und Kaufdatum.'], 422);
        }
        $statement = $db->prepare('INSERT INTO properties (user_id, name, address, purchase_price, purchase_date) VALUES (?, ?, ?, ?, ?)');
        $statement->execute([$userId, $name, $address, $price, $purchaseDate ?: null]);
        respond(['id' => (int)$db->lastInsertId()], 201);
    }

    if ($path === '/transactions' && $method === 'GET') {
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT) ?: null;
        $query = 'SELECT t.id, t.property_id, p.name AS property_name, t.kind, t.category, t.amount, t.transaction_date, t.description FROM transactions t JOIN properties p ON p.id = t.property_id WHERE t.user_id = ?';
        $params = [$userId];
        if ($propertyId !== null) {
            $query .= ' AND t.property_id = ?';
            $params[] = $propertyId;
        }
        $year = filter_input(INPUT_GET, 'year', FILTER_VALIDATE_INT);
        $month = filter_input(INPUT_GET, 'month', FILTER_VALIDATE_INT);
        if ($year !== false && $year !== null && $year >= 2000 && $year <= 2100
            && $month !== false && $month !== null && $month >= 1 && $month <= 12) {
            $periodStart = new DateTimeImmutable(sprintf('%04d-%02d-01', $year, $month));
            $query .= ' AND t.transaction_date >= ? AND t.transaction_date < ?';
            $params[] = $periodStart->format('Y-m-d');
            $params[] = $periodStart->modify('+1 month')->format('Y-m-d');
        }
        $query .= ' ORDER BY t.transaction_date DESC, t.id DESC LIMIT 100';
        $statement = $db->prepare($query);
        $statement->execute($params);
        respond(['transactions' => $statement->fetchAll()]);
    }

    if ($path === '/transactions' && $method === 'POST') {
        $input = request_data();
        $propertyId = filter_var($input['property_id'] ?? null, FILTER_VALIDATE_INT);
        $kind = $input['kind'] ?? '';
        $category = trim((string)($input['category'] ?? ''));
        $amount = filter_var($input['amount'] ?? null, FILTER_VALIDATE_FLOAT);
        $date = $input['transaction_date'] ?? '';
        $description = trim((string)($input['description'] ?? ''));
        if (!$propertyId || !in_array($kind, ['income', 'expense'], true) || $category === '' || mb_strlen($category) > 80
            || $amount === false || $amount <= 0 || !valid_date($date) || mb_strlen($description) > 500) {
            respond(['error' => 'Bitte prüfen Sie Datum, Betrag und Kategorie.'], 422);
        }
        $owner = $db->prepare('SELECT id FROM properties WHERE id = ? AND user_id = ?');
        $owner->execute([$propertyId, $userId]);
        if (!$owner->fetch()) {
            respond(['error' => 'Ferienwohnung nicht gefunden.'], 404);
        }
        $statement = $db->prepare('INSERT INTO transactions (user_id, property_id, kind, category, amount, transaction_date, description) VALUES (?, ?, ?, ?, ?, ?, ?)');
        $statement->execute([$userId, $propertyId, $kind, $category, $amount, $date, $description]);
        respond(['id' => (int)$db->lastInsertId()], 201);
    }

    if ($path === '/dashboard' && $method === 'GET') {
        $propertyId = filter_input(INPUT_GET, 'property_id', FILTER_VALIDATE_INT) ?: null;
        $today = new DateTimeImmutable('today');
        $year = filter_input(INPUT_GET, 'year', FILTER_VALIDATE_INT);
        $month = filter_input(INPUT_GET, 'month', FILTER_VALIDATE_INT);
        $year = $year !== false && $year !== null && $year >= 2000 && $year <= 2100 ? $year : (int)$today->format('Y');
        $month = $month !== false && $month !== null && $month >= 1 && $month <= 12 ? $month : (int)$today->format('m');
        $monthStart = new DateTimeImmutable(sprintf('%04d-%02d-01', $year, $month));
        $filter = $propertyId === null ? '' : ' AND property_id = ?';
        if ($propertyId !== null) {
            $owner = $db->prepare('SELECT id FROM properties WHERE id = ? AND user_id = ?');
            $owner->execute([$propertyId, $userId]);
            if (!$owner->fetch()) {
                respond(['error' => 'Ferienwohnung nicht gefunden.'], 404);
            }
        }
        $currentMonth = $monthStart->format('Y-m-d');
        $nextMonth = $monthStart->modify('+1 month')->format('Y-m-d');
        $yearStart = $monthStart->setDate($year, 1, 1)->format('Y-m-d');
        $nextYear = $monthStart->setDate($year + 1, 1, 1)->format('Y-m-d');
        $query = "SELECT
            COALESCE(SUM(CASE WHEN kind = 'income' AND transaction_date = CURRENT_DATE THEN amount ELSE 0 END), 0) AS income_today,
            COALESCE(SUM(CASE WHEN kind = 'income' AND transaction_date >= ? AND transaction_date < ? THEN amount ELSE 0 END), 0) AS income_month,
            COALESCE(SUM(CASE WHEN kind = 'expense' AND transaction_date >= ? AND transaction_date < ? THEN amount ELSE 0 END), 0) AS expense_month,
            COALESCE(SUM(CASE WHEN kind = 'income' AND transaction_date >= ? AND transaction_date < ? THEN amount ELSE 0 END), 0) AS income_year,
            COALESCE(SUM(CASE WHEN kind = 'expense' AND transaction_date >= ? AND transaction_date < ? THEN amount ELSE 0 END), 0) AS expense_year
            FROM transactions WHERE user_id = ?" . $filter;
        $statement = $db->prepare($query);
        $params = [$currentMonth, $nextMonth, $currentMonth, $nextMonth, $yearStart, $nextYear, $yearStart, $nextYear, $userId];
        if ($propertyId !== null) {
            $params[] = $propertyId;
        }
        $statement->execute($params);
        $totals = $statement->fetch();

        $balanceQuery = "SELECT COALESCE(SUM(CASE WHEN kind = 'income' THEN amount ELSE -amount END), 0) AS profit FROM transactions WHERE user_id = ?" . $filter;
        $balance = $db->prepare($balanceQuery);
        $balance->execute($propertyId === null ? [$userId] : [$userId, $propertyId]);
        $totals['profit'] = $balance->fetchColumn();

        $loanQuery = 'SELECT COALESCE(SUM(l.principal), 0) AS loan_balance FROM loans l WHERE l.user_id = ?' . ($propertyId === null ? '' : ' AND l.property_id = ?');
        $loans = $db->prepare($loanQuery);
        $loans->execute($propertyId === null ? [$userId] : [$userId, $propertyId]);
        $totals['loan_balance'] = $loans->fetchColumn();

        $chartStart = (new DateTimeImmutable('first day of this month'))->modify('-11 months')->format('Y-m-d');
        $monthExpression = getenv('DB_DRIVER') === 'sqlite'
            ? "strftime('%Y-%m', transaction_date)"
            : "DATE_FORMAT(transaction_date, '%Y-%m')";
        $monthlyQuery = "SELECT {$monthExpression} AS month, kind, SUM(amount) AS total FROM transactions WHERE user_id = ? AND transaction_date >= ?" . $filter . ' GROUP BY month, kind ORDER BY month';
        $monthly = $db->prepare($monthlyQuery);
        $monthly->execute($propertyId === null ? [$userId, $chartStart] : [$userId, $chartStart, $propertyId]);
        respond(['totals' => $totals, 'monthly' => $monthly->fetchAll()]);
    }

    if ($path === '/export.csv' && $method === 'GET') {
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="finanzen.csv"');
        header('Cache-Control: no-store');
        $output = fopen('php://output', 'w');
        fwrite($output, "\xEF\xBB\xBF");
        fputcsv($output, ['Datum', 'Ferienwohnung', 'Art', 'Kategorie', 'Betrag', 'Beschreibung'], ';');
        $statement = $db->prepare('SELECT t.transaction_date, p.name, t.kind, t.category, t.amount, t.description FROM transactions t JOIN properties p ON p.id = t.property_id WHERE t.user_id = ? ORDER BY t.transaction_date DESC');
        $statement->execute([$userId]);
        while ($row = $statement->fetch(PDO::FETCH_NUM)) {
            $row[2] = $row[2] === 'income' ? 'Einnahme' : 'Ausgabe';
            foreach ([1, 3, 5] as $index) {
                if (preg_match('/^[\x00-\x20]*[=+\-@]/', (string)$row[$index])) {
                    $row[$index] = "'" . $row[$index];
                }
            }
            fputcsv($output, $row, ';');
        }
        fclose($output);
        exit;
    }

    respond(['error' => 'Endpunkt nicht gefunden.'], 404);
} catch (Throwable $error) {
    error_log($error->getMessage());
    respond(['error' => 'Die Anfrage konnte nicht verarbeitet werden.'], 500);
}

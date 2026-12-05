<?php
declare(strict_types=1);

class TestOAuthStream
{
    public $context;
    public array $wrapper_data = ['HTTP/1.1 200 OK'];
    private string $body = '';
    private int $position = 0;

    public function stream_open(string $path, string $mode, int $options, ?string &$openedPath): bool
    {
        $http = stream_context_get_options($this->context)['http'];
        if ($path === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
            parse_str($http['content'], $parameters);
            $result = ['success' => ($parameters['response'] ?? '') === 'valid-captcha'];
        } elseif (preg_match('#^https://api\.pwnedpasswords\.com/range/[A-F0-9]{5}$#', $path) === 1) {
            $compromisedHash = strtoupper(sha1('CompromisedPassword!'));
            $requestedPrefix = substr($compromisedHash, 0, 5);
            $result = null;
            $this->body = str_repeat('0', 35) . ':0';
            if (substr($path, -5) === $requestedPrefix) {
                $this->body = substr($compromisedHash, 5) . ':3';
            }
            return true;
        } elseif (in_array($path, ['https://oauth2.googleapis.com/token', 'https://login.microsoftonline.com/common/oauth2/v2.0/token'], true)) {
            $provider = $path === 'https://oauth2.googleapis.com/token' ? 'google' : 'microsoft';
            parse_str($http['content'], $parameters);
            if ($parameters['client_id'] !== 'test-client' || $parameters['client_secret'] !== 'test-secret'
                || $parameters['redirect_uri'] !== getenv('APP_URL') . '/api/oauth/' . $provider . '/callback'
                || strlen($parameters['code_verifier']) < 43 || $parameters['grant_type'] !== 'authorization_code') {
                throw new RuntimeException('Invalid token exchange parameters');
            }
            $result = $parameters['code'] === 'token-failed'
                ? ['error' => 'invalid_grant'] : ['access_token' => $parameters['code']];
        } elseif (in_array($path, ['https://openidconnect.googleapis.com/v1/userinfo', 'https://graph.microsoft.com/oidc/userinfo'], true)) {
            if (preg_match('/Authorization: Bearer ([^\r\n]+)/', $http['header'], $matches) !== 1) {
                throw new RuntimeException('Missing access token');
            }
            $result = json_decode(base64_decode($matches[1]), true, 512, JSON_THROW_ON_ERROR);
        } elseif (str_starts_with($path, 'https://oauth2.googleapis.com/tokeninfo?id_token=')) {
            $parts = explode('.', rawurldecode(substr($path, strlen('https://oauth2.googleapis.com/tokeninfo?id_token='))));
            $claims = count($parts) === 3 ? json_decode((string)base64_decode(strtr($parts[1], '-_', '+/')), true) : null;
            $result = is_array($claims) ? $claims : ['error' => 'invalid_token'];
        } else {
            throw new RuntimeException('Unexpected outbound OAuth request');
        }
        $this->body = json_encode($result, JSON_THROW_ON_ERROR);
        return true;
    }

    public function stream_read(int $count): string
    {
        $chunk = substr($this->body, $this->position, $count);
        $this->position += strlen($chunk);
        return $chunk;
    }

    public function stream_eof(): bool
    {
        return $this->position >= strlen($this->body);
    }

    public function stream_stat(): array
    {
        return [];
    }
}

stream_wrapper_unregister('https');
stream_wrapper_register('https', TestOAuthStream::class);
if (PHP_SAPI === 'apache2handler') {
    putenv('APP_MAIL_FROM=smoke@fewodashboard.local');
    putenv('TURNSTILE_SITE_KEY=smoke-site-key');
    putenv('TURNSTILE_SECRET_KEY=smoke-secret-key');
}
if (PHP_SAPI === 'cli-server') {
    if (isset($_SERVER['HTTP_X_TEST_CLIENT_IP']) && filter_var($_SERVER['HTTP_X_TEST_CLIENT_IP'], FILTER_VALIDATE_IP)) {
        $_SERVER['REMOTE_ADDR'] = $_SERVER['HTTP_X_TEST_CLIENT_IP'];
    }
    require __DIR__ . '/../../public/api/index.php';
}

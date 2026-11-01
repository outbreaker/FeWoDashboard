<?php
declare(strict_types=1);

class TestOAuthStream
{
    public $context;
    private string $body = '';
    private int $position = 0;

    public function stream_open(string $path, string $mode, int $options, ?string &$openedPath): bool
    {
        $http = stream_context_get_options($this->context)['http'];
        if (in_array($path, ['https://oauth2.googleapis.com/token', 'https://login.microsoftonline.com/common/oauth2/v2.0/token'], true)) {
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
require __DIR__ . '/../../public/api/index.php';

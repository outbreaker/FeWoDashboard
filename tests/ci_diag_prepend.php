<?php
// Temporary CI diagnostic: surface the failing assertion as an annotation.
set_exception_handler(static function (Throwable $e): void {
    $msg = str_replace(["%","\r","\n"], ["%25","%0D","%0A"], $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    fwrite(STDOUT, "::error title=CI-DIAG::" . $msg . "\n");
    exit(255);
});
register_shutdown_function(static function (): void {
    $err = error_get_last();
    if ($err !== null && in_array($err['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
        $msg = str_replace(["%","\r","\n"], ["%25","%0D","%0A"], $err['message'] . ' @ ' . $err['file'] . ':' . $err['line']);
        fwrite(STDOUT, "::error title=CI-DIAG-FATAL::" . $msg . "\n");
    }
});

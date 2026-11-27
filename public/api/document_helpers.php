<?php
declare(strict_types=1);

function document_upload_mime(string $file, string $extension, string $detectedMime): ?string
{
    $allowed = [
        'pdf' => 'application/pdf',
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'png' => 'image/png',
        'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ];
    if (!isset($allowed[$extension])) {
        return null;
    }

    $expectedMime = $allowed[$extension];
    if ($detectedMime === $expectedMime) {
        return $expectedMime;
    }

    if ($extension === 'pdf') {
        $header = @file_get_contents($file, false, null, 0, 1024);
        return is_string($header) && strpos($header, '%PDF-') !== false ? $expectedMime : null;
    }

    $officeZip = in_array($extension, ['xlsx', 'docx'], true)
        && in_array($detectedMime, ['application/zip', 'application/x-zip', 'application/x-zip-compressed'], true);
    return $officeZip ? $expectedMime : null;
}

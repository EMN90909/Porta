<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

final class PortaBridge
{
    private static ?\FFI $ffi = null;

    private static function ffi(): \FFI
    {
        if (self::$ffi === null) {
            $lib = getenv('PORTA_ARTIFACT') ?: __DIR__ . '/libport.so';
            self::$ffi = \FFI::cdef(<<<'CDEF'
                typedef struct { const uint8_t *ptr; size_t len; } NqonSlice;
                NqonSlice NqonSlice(const uint8_t *input, size_t input_len);
                void noqeri_free(const uint8_t *ptr, size_t len);
            CDEF, $lib);
        }
        return self::$ffi;
    }

    public static function callPorta(string $input): string
    {
        $ffi = self::ffi();
        $len = strlen($input);
        $buf = $ffi->new("uint8_t[" . max(1, $len) . "]");
        if ($len > 0) {
            \FFI::memcpy($buf, $input, $len);
        }
        $slice = $ffi->NqonSlice($buf, $len);
        try {
            if ($slice->len === 0) {
                return '';
            }
            return \FFI::string($slice->ptr, $slice->len);
        } finally {
            $ffi->noqeri_free($slice->ptr, $slice->len);
        }
    }
}

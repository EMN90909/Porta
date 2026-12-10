/* SPDX-License-Identifier: MIT */
#ifndef NOQERI_PORTA_C_BRIDGE_H
#define NOQERI_PORTA_C_BRIDGE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    const uint8_t *ptr;
    size_t len;
} NqonSlice;

NqonSlice NqonSlice(const uint8_t *input, size_t input_len);
void noqeri_free(const uint8_t *ptr, size_t len);

#ifdef __cplusplus
}
#endif

#endif

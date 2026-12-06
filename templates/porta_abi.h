/* SPDX-License-Identifier: MIT OR Apache-2.0 */
#ifndef NOQERI_PORTA_ABI_H
#define NOQERI_PORTA_ABI_H

#include <stddef.h>
#include <stdint.h>

typedef struct {
    const uint8_t *ptr;
    size_t len;
} PortaNqonSlice;

PortaNqonSlice NqonSlice(const uint8_t *input, size_t input_len);
void noqeri_free(const uint8_t *ptr, size_t len);

#endif

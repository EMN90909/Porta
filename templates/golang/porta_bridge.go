// SPDX-License-Identifier: MIT OR Apache-2.0
package porta

/*
#cgo LDFLAGS: -L. -lport
#include <stdint.h>
#include <stdlib.h>
typedef struct { const uint8_t *ptr; size_t len; } PortaNqonSlice;
PortaNqonSlice NqonSlice(const uint8_t *input, size_t input_len);
void noqeri_free(const uint8_t *ptr, size_t len);
*/
import "C"
import "unsafe"

func CallPorta(input []byte) []byte {
	var ptr *C.uint8_t
	if len(input) != 0 { ptr = (*C.uint8_t)(unsafe.Pointer(&input[0])) }
	result := C.NqonSlice(ptr, C.size_t(len(input)))
	defer C.noqeri_free(result.ptr, result.len)
	if result.len != 0 && result.ptr == nil { panic("invalid Noqeri NQON slice") }
	if result.len == 0 { return []byte{} }
	if uint64(result.len) > 2147483647 { panic("Noqeri response exceeds C.int") }
	return C.GoBytes(unsafe.Pointer(result.ptr), C.int(result.len))
}

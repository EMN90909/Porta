# SPDX-License-Identifier: MIT
"""Generated Porta bridge: Python ctypes -> NQON -> native Noqeri."""
import ctypes
import os

class NqonSlice(ctypes.Structure):
    _fields_ = [("ptr", ctypes.POINTER(ctypes.c_ubyte)), ("len", ctypes.c_size_t)]

_lib = ctypes.CDLL(os.environ.get("PORTA_ARTIFACT", "./port.so"))
_call = _lib.NqonSlice
_call.argtypes = [ctypes.POINTER(ctypes.c_ubyte), ctypes.c_size_t]
_call.restype = NqonSlice
_free = _lib.noqeri_free
_free.argtypes = [ctypes.POINTER(ctypes.c_ubyte), ctypes.c_size_t]
_free.restype = None

def call_nqon(payload: bytes) -> bytes:
    source = (ctypes.c_ubyte * len(payload)).from_buffer_copy(payload)
    result = _call(source, len(payload))
    if result.len and not result.ptr:
        raise RuntimeError("Noqeri returned an invalid NQON slice")
    try:
        return bytes(result.ptr[i] for i in range(result.len)) if result.len else b""
    finally:
        _free(result.ptr, result.len)

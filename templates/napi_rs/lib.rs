// SPDX-License-Identifier: MIT
use napi_derive::napi;

#[repr(C)]
pub struct NqonSlice {
    pub ptr: *const u8,
    pub len: usize,
}

extern "C" {
    fn NqonSlice(input: *const u8, input_len: usize) -> NqonSlice;
    fn noqeri_free(ptr: *const u8, len: usize);
}

#[napi]
pub fn call_porta(input: napi::bindgen_prelude::Buffer) -> napi::bindgen_prelude::Buffer {
    let slice = unsafe { NqonSlice(input.as_ptr(), input.len()) };
    let out = if slice.len == 0 || slice.ptr.is_null() {
        Vec::new()
    } else {
        unsafe { std::slice::from_raw_parts(slice.ptr, slice.len) }.to_vec()
    };
    unsafe { noqeri_free(slice.ptr, slice.len) };
    out.into()
}

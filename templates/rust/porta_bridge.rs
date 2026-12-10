// SPDX-License-Identifier: MIT
#[repr(C)]
pub struct NqonSlice { pub ptr: *const u8, pub len: usize }
extern "C" {
    fn NqonSlice(input: *const u8, input_len: usize) -> NqonSlice;
    fn noqeri_free(ptr: *const u8, len: usize);
}

struct OwnedNqon { ptr: *const u8, len: usize }

impl Drop for OwnedNqon {
    fn drop(&mut self) {
        unsafe { noqeri_free(self.ptr, self.len) }
    }
}

pub fn call_porta(input: &[u8]) -> Vec<u8> {
    let slice = unsafe { NqonSlice(input.as_ptr(), input.len()) };
    if slice.len != 0 && slice.ptr.is_null() { panic!("invalid Noqeri NQON slice") }
    let owned = OwnedNqon { ptr: slice.ptr, len: slice.len };
    if owned.len == 0 { return Vec::new() }
    unsafe { std::slice::from_raw_parts(owned.ptr, owned.len).to_vec() }
}

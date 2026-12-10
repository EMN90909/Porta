// SPDX-License-Identifier: MIT
use magnus::{function, prelude::*, Error};

#[repr(C)]
pub struct NqonSlice {
    pub ptr: *const u8,
    pub len: usize,
}

extern "C" {
    fn NqonSlice(input: *const u8, input_len: usize) -> NqonSlice;
    fn noqeri_free(ptr: *const u8, len: usize);
}

fn call_porta(input: magnus::RString) -> Result<magnus::RString, Error> {
    let bytes = unsafe { input.as_slice() };
    let slice = unsafe { NqonSlice(bytes.as_ptr(), bytes.len()) };
    let out = if slice.len == 0 || slice.ptr.is_null() {
        magnus::RString::from_slice(&[])
    } else {
        magnus::RString::from_slice(unsafe { std::slice::from_raw_parts(slice.ptr, slice.len) })
    };
    unsafe { noqeri_free(slice.ptr, slice.len) };
    Ok(out)
}

#[magnus::init]
fn init(ruby: &magnus::Ruby) -> Result<(), Error> {
    let module = ruby.define_module("PortaNative")?;
    module.define_singleton_method("call_porta", function!(call_porta, 1))?;
    Ok(())
}

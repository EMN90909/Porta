// SPDX-License-Identifier: MIT
use pyo3::prelude::*;
use pyo3::types::PyBytes;

#[repr(C)]
pub struct NqonSlice {
    pub ptr: *const u8,
    pub len: usize,
}

extern "C" {
    fn NqonSlice(input: *const u8, input_len: usize) -> NqonSlice;
    fn noqeri_free(ptr: *const u8, len: usize);
}

#[pyfunction]
fn call_porta<'py>(py: Python<'py>, input: &[u8]) -> Bound<'py, PyBytes> {
    let slice = unsafe { NqonSlice(input.as_ptr(), input.len()) };
    let res = if slice.len == 0 || slice.ptr.is_null() {
        PyBytes::new_bound(py, &[])
    } else {
        let bytes = unsafe { std::slice::from_raw_parts(slice.ptr, slice.len) };
        PyBytes::new_bound(py, bytes)
    };
    unsafe { noqeri_free(slice.ptr, slice.len) };
    res
}

#[pymodule]
fn porta_pyo3(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(call_porta, m)?)?;
    Ok(())
}

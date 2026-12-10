// SPDX-License-Identifier: MIT
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn call_porta(input: &[u8]) -> Vec<u8> {
    input.to_vec()
}

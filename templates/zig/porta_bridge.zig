// SPDX-License-Identifier: MIT
const std = @import("std");
const NqonSlice = extern struct { ptr: [*]const u8, len: usize };
extern fn NqonSlice(input: [*]const u8, input_len: usize) NqonSlice;
extern fn noqeri_free(ptr: [*]const u8, len: usize) void;

pub fn callPorta(allocator: std.mem.Allocator, input: []const u8) ![]u8 {
    const input_ptr: [*]const u8 = if (input.len == 0) @ptrFromInt(0) else input.ptr;
    const result = NqonSlice(input_ptr, input.len);
    defer noqeri_free(result.ptr, result.len);
    if (result.len != 0 and result.ptr == @as([*]const u8, @ptrFromInt(0))) return error.InvalidNqonSlice;
    if (result.len == 0) return &[_]u8{};
    return allocator.dupe(u8, result.ptr[0..result.len]);
}

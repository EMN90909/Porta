# SPDX-License-Identifier: MIT
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential)]
public struct NqonSlice { public IntPtr Ptr; public UIntPtr Len; }
public static class PortaNative {
    [DllImport("porta", CallingConvention = CallingConvention.Cdecl, EntryPoint = "NqonSlice")]
    public static extern NqonSlice CallNqon(byte[] input, UIntPtr len);
    [DllImport("porta", CallingConvention = CallingConvention.Cdecl, EntryPoint = "noqeri_free")]
    public static extern void Free(IntPtr ptr, UIntPtr len);
}
"@

function Invoke-Porta {
    param([byte[]]$InputBytes)
    $slice = [PortaNative]::CallNqon($InputBytes, [UIntPtr]::new([uint64]$InputBytes.Length))
    try {
        $n = [int]$slice.Len.ToUInt64()
        if ($n -eq 0) { return [byte[]]@() }
        $out = [byte[]]::new($n)
        [System.Runtime.InteropServices.Marshal]::Copy($slice.Ptr, $out, 0, $n)
        return $out
    } finally {
        [PortaNative]::Free($slice.Ptr, $slice.Len)
    }
}

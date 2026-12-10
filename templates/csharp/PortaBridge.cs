// SPDX-License-Identifier: MIT
using System;
using System.Runtime.InteropServices;

namespace Noqeri.Porta
{
    [StructLayout(LayoutKind.Sequential)]
    public struct NqonSlice
    {
        public IntPtr Ptr;
        public nuint Len;
    }

    public static partial class PortaBridge
    {
        private const string NativeLib = "porta";

        [DllImport(NativeLib, CallingConvention = CallingConvention.Cdecl, EntryPoint = "NqonSlice")]
        private static extern NqonSlice CallNqon(byte[] input, nuint inputLen);

        [DllImport(NativeLib, CallingConvention = CallingConvention.Cdecl, EntryPoint = "noqeri_free")]
        private static extern void NoqeriFree(IntPtr ptr, nuint len);

        public static byte[] CallPorta(byte[] input)
        {
            NqonSlice slice = CallNqon(input, (nuint)input.Length);
            try
            {
                int count = checked((int)slice.Len);
                if (count == 0) return Array.Empty<byte>();
                byte[] output = new byte[count];
                Marshal.Copy(slice.Ptr, output, 0, count);
                return output;
            }
            finally
            {
                NoqeriFree(slice.Ptr, slice.Len);
            }
        }
    }
}

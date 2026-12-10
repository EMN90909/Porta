// SPDX-License-Identifier: MIT
import Foundation
import PortaCABI

public enum PortaBridge {
    public static func callPorta(_ input: Data) -> Data {
        return input.withUnsafeBytes { rawBuf in
            let ptr = rawBuf.bindMemory(to: UInt8.self).baseAddress
            let slice = NqonSlice(ptr, rawBuf.count)
            defer { noqeri_free(slice.ptr, slice.len) }
            guard slice.len > 0, let outPtr = slice.ptr else { return Data() }
            return Data(bytes: outPtr, count: slice.len)
        }
    }
}

// SPDX-License-Identifier: MIT
package noqeri.porta

object PortaBridge {
    init {
        val artifact = System.getenv("PORTA_ARTIFACT")
        if (!artifact.isNullOrEmpty()) System.load(artifact) else System.loadLibrary("porta_jni")
    }

    @JvmStatic
    external fun callPorta(input: ByteArray): ByteArray
}

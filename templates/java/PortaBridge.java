// SPDX-License-Identifier: MIT
package noqeri.porta;

public final class PortaBridge {
    static {
        String artifact = System.getenv("PORTA_ARTIFACT");
        if (artifact != null && !artifact.isEmpty()) {
            System.load(artifact);
        } else {
            System.loadLibrary("porta_jni");
        }
    }

    private PortaBridge() {}

    public static native byte[] callPorta(byte[] input);
}

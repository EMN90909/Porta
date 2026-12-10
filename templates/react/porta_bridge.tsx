// SPDX-License-Identifier: MIT
import { useCallback, useState } from "react";
import { callPorta } from "../typescript/porta_bridge";

export function usePortaAction() {
  const [error, setError] = useState<Error | null>(null);
  const run = useCallback((input: Uint8Array) => {
    setError(null);
    try { return callPorta(input); }
    catch (cause) { const next = cause instanceof Error ? cause : new Error(String(cause)); setError(next); throw next; }
  }, []);
  return { run, error };
}

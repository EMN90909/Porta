// SPDX-License-Identifier: MIT
// Use from +server.ts or a form action, not from a browser-only component.
import { callPorta } from "../typescript/porta_bridge";

export function runPortaServerAction(input: Uint8Array): Uint8Array {
  return callPorta(input);
}

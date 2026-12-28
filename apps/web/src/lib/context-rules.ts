export interface ContextRuleLike {
  id?: number;
  context_type?: unknown;
  signers?: unknown;
  policies?: unknown;
}

export interface ExternalSignerLike {
  tag: string;
  values: readonly unknown[];
}

export function contextRuleCallContractTarget(rule: ContextRuleLike): string | null {
  const context = rule.context_type;
  if (Array.isArray(context)) {
    return context[0] === "CallContract" && typeof context[1] === "string" ? context[1] : null;
  }
  if (context && typeof context === "object") {
    const typed = context as { tag?: unknown; values?: unknown[] };
    return typed.tag === "CallContract" && typeof typed.values?.[0] === "string"
      ? typed.values[0]
      : null;
  }
  return null;
}

export function toSignerBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView;
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  if (Array.isArray(value) && value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
    return Uint8Array.from(value as number[]);
  }
  if (value && typeof value === "object") {
    const numericEntries = Object.entries(value)
      .filter(([key]) => /^\d+$/.test(key))
      .sort(([left], [right]) => Number(left) - Number(right));
    if (
      numericEntries.length > 0 &&
      numericEntries.every(([, byte]) => Number.isInteger(byte) && Number(byte) >= 0 && Number(byte) <= 255)
    ) {
      return Uint8Array.from(numericEntries.map(([, byte]) => Number(byte)));
    }
  }
  return null;
}

export function signerParts(
  signer: unknown,
): { tag: string; verifier: string; keyData: Uint8Array } | null {
  let tag: unknown;
  let verifier: unknown;
  let keyData: unknown;
  if (Array.isArray(signer)) {
    [tag, verifier, keyData] = signer;
  } else if (signer && typeof signer === "object") {
    const typed = signer as { tag?: unknown; values?: unknown[] };
    tag = typed.tag;
    verifier = typed.values?.[0];
    keyData = typed.values?.[1];
  }
  const bytes = toSignerBytes(keyData);
  if (tag !== "External" || typeof verifier !== "string" || !bytes) return null;
  return { tag, verifier, keyData: bytes };
}

export function sameExternalSigner(left: unknown, right: unknown): boolean {
  const leftParts = signerParts(left);
  const rightParts = signerParts(right);
  if (!leftParts || !rightParts) return false;
  if (leftParts.verifier !== rightParts.verifier) return false;
  if (leftParts.keyData.length !== rightParts.keyData.length) return false;
  return leftParts.keyData.every((byte, index) => byte === rightParts.keyData[index]);
}

export function contextRuleHasSigners(
  rule: ContextRuleLike,
  target: string,
  signers: readonly unknown[],
): boolean {
  if (contextRuleCallContractTarget(rule) !== target) return false;
  if (!Array.isArray(rule.signers) || rule.signers.length !== signers.length) return false;
  return signers.every((wanted) =>
    (rule.signers as unknown[]).some((existing) => sameExternalSigner(existing, wanted)),
  );
}

export function findContextRuleWithSigners(
  rules: readonly ContextRuleLike[],
  target: string,
  signers: readonly unknown[],
): ContextRuleLike | undefined {
  return rules.find((rule) => contextRuleHasSigners(rule, target, signers));
}

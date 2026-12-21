function b64urlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

class CborReader {
  constructor(
    private readonly bytes: Uint8Array,
    public offset = 0,
  ) {}

  private read(n: number): Uint8Array {
    const slice = this.bytes.subarray(this.offset, this.offset + n);
    this.offset += n;
    return slice;
  }

  readByte(): number {
    return this.bytes[this.offset++] ?? 0;
  }

  readUint(additional: number): number {
    if (additional < 24) return additional;
    if (additional === 24) return this.readByte();
    if (additional === 25) {
      const b = this.read(2);
      return (b[0]! << 8) | b[1]!;
    }
    if (additional === 26) {
      const b = this.read(4);
      return ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
    }
    throw new Error("Unsupported CBOR length");
  }

  readItem(): unknown {
    const initial = this.readByte();
    const major = initial >> 5;
    const additional = initial & 0x1f;
    if (major === 0) return this.readUint(additional);
    if (major === 1) return -1 - this.readUint(additional);
    if (major === 2) return this.read(this.readUint(additional));
    if (major === 3) return new TextDecoder().decode(this.read(this.readUint(additional)));
    if (major === 4) {
      const len = this.readUint(additional);
      return Array.from({ length: len }, () => this.readItem());
    }
    if (major === 5) {
      const len = this.readUint(additional);
      const map = new Map<unknown, unknown>();
      for (let i = 0; i < len; i++) map.set(this.readItem(), this.readItem());
      return map;
    }
    throw new Error(`Unsupported CBOR major type ${major}`);
  }
}

export function extractP256PublicKeyFromAttestation(attestationObjectB64: string): Uint8Array {
  const attestation = new CborReader(b64urlToBytes(attestationObjectB64)).readItem();
  if (!(attestation instanceof Map)) throw new Error("Invalid attestation object");
  const authData = attestation.get("authData");
  if (!(authData instanceof Uint8Array) || authData.length < 55) {
    throw new Error("Attestation is missing authenticator data");
  }
  const flags = authData[32] ?? 0;
  if ((flags & 0x40) === 0) throw new Error("Attestation has no credential public key");
  let offset = 37 + 16;
  const credLen = ((authData[offset] ?? 0) << 8) | (authData[offset + 1] ?? 0);
  offset += 2 + credLen;
  const coseBytes = authData.subarray(offset);
  const cose = new CborReader(coseBytes).readItem();
  if (!(cose instanceof Map)) throw new Error("Invalid COSE public key");
  const x = cose.get(-2);
  const y = cose.get(-3);
  if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) {
    throw new Error("Passkey credential is not a secp256r1 public key");
  }
  const uncompressed = new Uint8Array(65);
  uncompressed[0] = 0x04;
  uncompressed.set(x, 1);
  uncompressed.set(y, 33);
  return uncompressed;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

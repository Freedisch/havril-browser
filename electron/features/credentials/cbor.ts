// The small part of CBOR (RFC 8949) that WebAuthn uses: integers, byte and text strings, arrays, maps and booleans.
// Maps are JavaScript `Map`s so their keys keep the order WebAuthn's canonical form asks for.

export type CborValue = number | bigint | string | boolean | null | Uint8Array | CborValue[] | Map<CborValue, CborValue>;

function head(major: number, length: number | bigint): Buffer {
  const value = BigInt(length);
  if (value < 24n) return Buffer.from([(major << 5) | Number(value)]);
  if (value < 0x100n) return Buffer.from([(major << 5) | 24, Number(value)]);
  if (value < 0x10000n) {
    const bytes = Buffer.alloc(3); bytes[0] = (major << 5) | 25; bytes.writeUInt16BE(Number(value), 1); return bytes;
  }
  if (value < 0x100000000n) {
    const bytes = Buffer.alloc(5); bytes[0] = (major << 5) | 26; bytes.writeUInt32BE(Number(value), 1); return bytes;
  }
  const bytes = Buffer.alloc(9); bytes[0] = (major << 5) | 27; bytes.writeBigUInt64BE(value, 1); return bytes;
}

export function encodeCbor(value: CborValue): Buffer {
  if (typeof value === 'number' || typeof value === 'bigint') {
    if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new TypeError('CBOR encoding supports integers only');
    const integer = BigInt(value);
    return integer >= 0n ? head(0, integer) : head(1, -1n - integer);
  }
  if (typeof value === 'string') {
    const bytes = Buffer.from(value, 'utf8');
    return Buffer.concat([head(3, bytes.length), bytes]);
  }
  if (typeof value === 'boolean') return Buffer.from([value ? 0xf5 : 0xf4]);
  if (value === null) return Buffer.from([0xf6]);
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), value]);
  if (Array.isArray(value)) return Buffer.concat([head(4, value.length), ...value.map(encodeCbor)]);
  if (value instanceof Map) {
    const parts = [head(5, value.size)];
    for (const [key, item] of value) parts.push(encodeCbor(key), encodeCbor(item));
    return Buffer.concat(parts);
  }
  throw new TypeError('Unsupported CBOR value');
}

/** Decodes one CBOR item. `end` is where it stopped, since authenticator data puts more bytes after its public key. */
export function decodeCbor(input: Uint8Array, start = 0): { value: CborValue; end: number } {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  let offset = start;
  const need = (count: number) => { if (offset + count > bytes.length) throw new RangeError('Truncated CBOR'); };
  const item = (): CborValue => {
    need(1);
    const initial = bytes[offset++];
    const major = initial >> 5;
    const info = initial & 31;
    if (major === 7) {
      if (info === 20) return false;
      if (info === 21) return true;
      if (info === 22) return null;
      throw new TypeError('Unsupported CBOR simple value');
    }
    let length: bigint;
    if (info < 24) length = BigInt(info);
    else if (info === 24) { need(1); length = BigInt(bytes[offset]); offset += 1; }
    else if (info === 25) { need(2); length = BigInt(bytes.readUInt16BE(offset)); offset += 2; }
    else if (info === 26) { need(4); length = BigInt(bytes.readUInt32BE(offset)); offset += 4; }
    else if (info === 27) { need(8); length = bytes.readBigUInt64BE(offset); offset += 8; }
    else throw new TypeError('Indefinite-length CBOR is not supported');
    const small = (integer: bigint) => integer >= BigInt(Number.MIN_SAFE_INTEGER) && integer <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(integer) : integer;
    if (major === 0) return small(length);
    if (major === 1) return small(-1n - length);
    const count = Number(length);
    if (major === 2 || major === 3) {
      need(count);
      const slice = bytes.subarray(offset, offset + count);
      offset += count;
      return major === 2 ? new Uint8Array(slice) : slice.toString('utf8');
    }
    if (major === 4) return Array.from({ length: count }, item);
    if (major === 5) {
      const map = new Map<CborValue, CborValue>();
      for (let index = 0; index < count; index += 1) { const key = item(); map.set(key, item()); }
      return map;
    }
    throw new TypeError('Unsupported CBOR type');
  };
  const value = item();
  return { value, end: offset };
}

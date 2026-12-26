// The few ABI pieces this tool needs. `approve` is only encoded here; the user's wallet signs it.
const strip = (hex) => hex.replace(/^0x/, '');
const word = (value) => BigInt(value).toString(16).padStart(64, '0');

export const SELECTOR = {
  aggregate3: '82ad56cb',
  getEthBalance: '4d2301cc',
  getBlockNumber: '42cbb15c',
  balanceOf: '70a08231',
  allowance: 'dd62ed3e',
  totalSupply: '18160ddd',
  decimals: '313ce567',
  approve: '095ea7b3',
};

export function normalizeAddress(input) {
  const text = String(input).trim();
  // Never echo the input: someone may paste something that is not public.
  if (!/^0x[0-9a-fA-F]{40}$/.test(text)) throw new Error('Expected a public address: 0x followed by 40 hex characters.');
  return text.toLowerCase();
}

export const encodeCall = (selector, ...addresses) => `0x${selector}${addresses.map((a) => word(normalizeAddress(a))).join('')}`;

export const encodeApprove = (spender, amount) => `0x${SELECTOR.approve}${word(normalizeAddress(spender))}${word(amount)}`;

export function encodeAggregate3(calls) {
  const tuples = calls.map(({ target, data }) => {
    const bytes = strip(data);
    const padded = bytes.padEnd(Math.ceil(bytes.length / 64) * 64, '0');
    return word(target) + word(1) + word(0x60) + word(bytes.length / 2) + padded; // allowFailure = true
  });
  let offset = calls.length * 32;
  const offsets = tuples.map((tuple) => {
    const current = word(offset);
    offset += tuple.length / 2;
    return current;
  });
  return `0x${SELECTOR.aggregate3}${word(0x20)}${word(calls.length)}${offsets.join('')}${tuples.join('')}`;
}

export function decodeAggregate3(hex) {
  const data = strip(hex);
  const at = (byte) => {
    const slice = data.slice(byte * 2, byte * 2 + 64);
    if (slice.length !== 64) throw new Error('Truncated Multicall3 response.');
    return BigInt(`0x${slice}`);
  };
  const base = Number(at(0));
  const count = Number(at(base));
  const start = base + 32;
  return Array.from({ length: count }, (_, i) => {
    const tuple = start + Number(at(start + i * 32));
    const bytes = tuple + Number(at(tuple + 32));
    const length = Number(at(bytes));
    const value = data.slice((bytes + 32) * 2, (bytes + 32 + length) * 2);
    return { ok: at(tuple) === 1n, data: `0x${value}` };
  });
}

/** A uint256 result, or null when the call failed. Null must never be read as zero. */
export const asUint = ({ ok, data }) => (ok && data.length === 66 ? BigInt(data) : null);

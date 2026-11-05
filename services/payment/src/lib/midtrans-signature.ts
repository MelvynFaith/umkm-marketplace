export interface SignatureInput {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  serverKey: string;
}

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Midtrans notification signature:
 * SHA512(order_id + status_code + gross_amount + serverKey)
 *
 * Uses Web Crypto so it runs on both Workers and Node 22+.
 */
export async function computeSignature(input: SignatureInput): Promise<string> {
  const material = `${input.orderId}${input.statusCode}${input.grossAmount}${input.serverKey}`;
  const digest = await crypto.subtle.digest('SHA-512', encoder.encode(material));
  return toHex(digest);
}

/**
 * Constant-time comparison for hex digests. Comparing character by character
 * avoids leaking how many leading characters matched.
 */
function constantTimeEquals(a: string, b: string): boolean {
  const length = Math.max(a.length, b.length);
  let mismatch = a.length === b.length ? 0 : 1;

  for (let i = 0; i < length; i += 1) {
    const aCode = i < a.length ? a.charCodeAt(i) : 0;
    const bCode = i < b.length ? b.charCodeAt(i) : 0;
    mismatch |= aCode ^ bCode;
  }

  return mismatch === 0;
}

export async function verifySignature(
  input: SignatureInput,
  providedSignature: string
): Promise<boolean> {
  if (typeof providedSignature !== 'string' || providedSignature.length === 0) {
    return false;
  }

  const expected = await computeSignature(input);
  return constantTimeEquals(expected, providedSignature.toLowerCase());
}

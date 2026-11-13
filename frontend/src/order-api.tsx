import { ApiError, authOrigin } from './api';
import type { Session } from './auth';
const gatewayOrigin = new URL(import.meta.env.VITE_GATEWAY_URL || authOrigin).origin;
export type Status = "PENDING_PAYMENT" | "PAID" | "SHIPPED" | "COMPLETED" | "CANCELLED" | "EXPIRED";
interface Link { href: string; method: "GET" | "POST" }
export interface Order {
  id: string; status: Status; shopId: string; totalAmount: number; expiresAt: string; createdAt: string;
  items: { productId: string; name: string; unitPrice: number; quantity: number; subtotal: number }[];
  paidAt: string | null; shippedAt: string | null; completedAt: string | null; cancelledAt: string | null;
  cancellationReason: "BUYER_CANCELLED" | "PAYMENT_FAILED" | null; requiresReconciliation: boolean;
  _links: { self: Link; pay?: Link; cancel?: Link; ship?: Link; complete?: Link };
}
const errorMessage: Record<string, string> = {
  STOCK_CONFLICT: "Stok tidak cukup untuk jumlah ini. Kurangi jumlah atau pilih produk lain.",
  CATALOG_UNAVAILABLE: "Layanan stok sedang tidak tersedia. Coba lagi sebentar; pesanan tidak akan tercatat dua kali.",
  REQUEST_IN_PROGRESS: "Pesanan sebelumnya masih diproses. Coba lagi beberapa detik lagi.",
  INVALID_TRANSITION: "Status pesanan sudah berubah. Muat ulang halaman untuk melihat status terbaru.",
  RATE_LIMITED: "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.",
};
export async function requestOrder<T>(path: string, session: Session, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(gatewayOrigin + path, {
      ...init, cache: "no-store",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${session.token}`, ...init.headers },
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError("Koneksi terputus. Periksa koneksi lalu coba lagi.");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const code = body?.error?.code || "SERVER_ERROR";
    throw new ApiError(errorMessage[code] || body?.error?.message || "Permintaan belum berhasil. Silakan coba lagi.", code, body?.error?.correlationId);
  }
  return body as T;
}
export function OrderFailure({ error }: { error: unknown }) {
  if (!error) return null;
  return <p className="order-error" role="alert">
    {error instanceof Error ? error.message : "Terjadi kesalahan."}
    {error instanceof ApiError && error.correlationId && <small> ID bantuan: {error.correlationId}</small>}
  </p>;
}


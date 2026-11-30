export interface Product {
  id: string;
  name: string;
  category: "FOOD" | "CLOTHING";
  price: number;
  currency: string;
  onHand: number;
  reserved: number;
  available: number;
  imageUrl?: string | null;
  shop: { id: string; name: string };
  expiryDate?: string;
  size?: string;
}
export interface Connection {
  nodes: Product[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}
export class ApiError extends Error {
  constructor(
    message: string,
    public code = "NETWORK_ERROR",
    public correlationId?: string,
  ) {
    super(message);
  }
}
const endpoint = import.meta.env.VITE_CATALOG_URL || "/api/catalog/graphql";
export const authOrigin = new URL(
  import.meta.env.VITE_AUTH_URL || "http://127.0.0.1:3001",
).origin;
export const fields = `id name category price currency onHand reserved available imageUrl shop { id name }
  ... on FoodProduct { expiryDate } ... on ClothingProduct { size }`;
export async function graphql<T>(
  query: string,
  variables: Record<string, unknown> = {},
  token?: string,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ query, variables }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(
      "Koneksi ke katalog terputus. Periksa koneksi lalu coba lagi.",
    );
  }
  const body = await response.json().catch(() => null);
  const error = body?.errors?.[0] || body?.error;
  if (!response.ok || error || !body?.data)
    throw new ApiError(
      error?.message || "Katalog belum dapat dimuat. Silakan coba lagi.",
      error?.extensions?.code || error?.code || "SERVER_ERROR",
      error?.extensions?.correlationId || error?.correlationId,
    );
  return body.data as T;
}
export async function allProducts(
  token?: string,
  signal?: AbortSignal,
): Promise<Product[]> {
  const result: Product[] = [];
  let after: string | null = null;
  do {
    const field = token ? "myProducts" : "products";
    const data: Record<string, Connection> = await graphql(
      `query Catalog($after: String) { ${field}(first: 50, after: $after) { nodes { ${fields} } pageInfo { hasNextPage endCursor } } }`,
      { after },
      token,
      signal,
    );
    const connection: Connection = data[field];
    result.push(...connection.nodes);
    if (!connection.pageInfo.hasNextPage) return result;
    if (
      !connection.pageInfo.endCursor ||
      connection.pageInfo.endCursor === after
    )
      throw new ApiError("Halaman katalog tidak valid. Coba muat ulang.");
    after = connection.pageInfo.endCursor;
  } while (true);
}
export const categoryLabel = (category: Product["category"]) =>
  category === "FOOD" ? "Makanan" : "Pakaian";
export const rupiah = (value: number) =>
  new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(value);

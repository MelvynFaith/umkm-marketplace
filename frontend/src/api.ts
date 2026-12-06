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
const catalogImagePath = /^\/catalog\/images\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
export const catalogImagesEndpoint = endpoint.endsWith("/graphql")
  ? `${endpoint.slice(0, -"/graphql".length)}${endpoint.startsWith("/api/catalog") ? "/images" : "/catalog/images"}`
  : "/api/catalog/images";
export const allowedProductImageTypes = ["image/jpeg", "image/png", "image/webp"] as const;
export const maxProductImageBytes = 2 * 1024 * 1024;
export function resolveCatalogImageUrl(imageUrl: string | null | undefined): string | null {
  if (typeof imageUrl !== "string") return null;
  const trimmed = imageUrl.trim();
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  const match = catalogImagePath.exec(trimmed);
  return match ? `${catalogImagesEndpoint}/${match[1]}` : null;
}
export async function uploadProductImage(file: File, token: string): Promise<string> {
  if (!allowedProductImageTypes.includes(file.type as (typeof allowedProductImageTypes)[number])) {
    throw new ApiError("Format foto harus JPG, PNG, atau WebP.", "UNSUPPORTED_MEDIA_TYPE");
  }
  if (file.size <= 0 || file.size > maxProductImageBytes) {
    throw new ApiError("Ukuran foto maksimal 2 MB.", "BODY_TOO_LARGE");
  }
  let response: Response;
  try {
    response = await fetch(catalogImagesEndpoint, {
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: {
        "Content-Type": file.type,
        Authorization: `Bearer ${token}`,
      },
      body: file,
    });
  } catch {
    throw new ApiError("Koneksi unggah foto terputus. Periksa koneksi lalu coba lagi.");
  }
  const body = await response.json().catch(() => null);
  const error = body?.error;
  if (!response.ok || error || typeof body?.id !== "string" || typeof body?.path !== "string") {
    throw new ApiError(
      error?.message || "Foto produk belum dapat diunggah. Silakan coba lagi.",
      error?.code || "SERVER_ERROR",
      error?.correlationId,
    );
  }
  return catalogImagesEndpoint.startsWith("https://")
    ? `${catalogImagesEndpoint}/${body.id}`
    : body.path;
}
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

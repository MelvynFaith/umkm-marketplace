import "./docs.css";
export const exampleQuery = `query KatalogPublik {
  products(first: 10) {
    nodes {
      id
      name
      category
      price
      currency
      available
      shop { id name }
      ... on FoodProduct { expiryDate }
      ... on ClothingProduct { size }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;
export async function configuration(): Promise<{
  authUrl: string;
  catalogUrl: string;
}> {
  const response = await fetch("/api-docs/generated/config.json", {
    cache: "no-store",
  });
  if (!response.ok)
    throw new Error(
      "Konfigurasi dokumentasi belum tersedia. Jalankan npm run docs:build.",
    );
  const config = await response.json();
  return {
    authUrl: new URL(config.authUrl, location.origin).href.replace(/\/$/, ""),
    catalogUrl: new URL(config.catalogUrl, location.origin).href,
  };
}
export function showError(error: unknown) {
  const target = document.getElementById("docs-message");
  if (target) {
    target.hidden = false;
    target.textContent =
      error instanceof Error
        ? error.message
        : "Dokumentasi belum dapat dimuat. Coba muat ulang halaman.";
  }
}
export function showEndpoint(id: string, url: string) {
  const target = document.getElementById(id) as HTMLAnchorElement | null;
  if (target) {
    target.href = url;
    target.textContent = url;
  }
}

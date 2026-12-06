import { useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  fields,
  graphql,
  uploadProductImage,
  type Product,
} from "./api";
import { ProductPhotoField } from "./ProductPhotoField";

interface Shop { id: string; name: string }
type Category = Product["category"];

export function SellerCatalogActions({
  products,
  token,
  onProductCreated,
}: {
  products: Product[];
  token: string;
  onProductCreated: (product: Product) => void;
}) {
  const [knownShop, setKnownShop] = useState<Shop | null>(() => products[0]?.shop ?? null);
  const [shopName, setShopName] = useState("");
  const [updatedShopName, setUpdatedShopName] = useState("");
  const [category, setCategory] = useState<Category>("FOOD");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [onHand, setOnHand] = useState("");
  const [attribute, setAttribute] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [creatingShop, setCreatingShop] = useState(false);
  const [creatingProduct, setCreatingProduct] = useState(false);
  const [updatingShop, setUpdatingShop] = useState(false);
  const [productFormOpen, setProductFormOpen] = useState(false);
  const [shopFormOpen, setShopFormOpen] = useState(false);
  const [shopLoaded, setShopLoaded] = useState(Boolean(products[0]));
  const [loadingShop, setLoadingShop] = useState(false);
  const [shopLookupError, setShopLookupError] = useState(false);
  const [shopLookupAttempt, setShopLookupAttempt] = useState(0);
  const [error, setError] = useState("");
  const [shopConflict, setShopConflict] = useState(false);
  const shop = knownShop ?? products[0]?.shop ?? null;
  const busy = creatingShop || creatingProduct || updatingShop;

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(photoFile);
    setPhotoPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [photoFile]);

  function clearPhotoFile() {
    setPhotoFile(null);
  }

  useEffect(() => {
    let active = true;
    const productShop = products[0]?.shop;
    if (productShop) {
      setKnownShop(productShop);
      setShopLoaded(true);
      setShopLookupError(false);
      return () => { active = false; };
    }

    setKnownShop(null);
    setShopLoaded(false);
    setLoadingShop(true);
    setShopLookupError(false);
    void graphql<{ myShop: Shop | null }>("query MyShop { myShop { id name } }", {}, token)
      .then(({ myShop }) => {
        if (!active) return;
        setKnownShop(myShop);
        setShopLoaded(true);
        if (myShop) {
          setShopConflict(false);
          setError("");
        }
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setShopLookupError(true);
        setError(cause instanceof Error ? cause.message : "Toko belum dapat dimuat.");
      })
      .finally(() => {
        if (active) setLoadingShop(false);
      });
    return () => { active = false; };
  }, [products[0]?.shop.id, shopLookupAttempt, token]);

  async function createShop(event: FormEvent) {
    event.preventDefault();
    if (creatingShop) return;
    setCreatingShop(true);
    setError("");
    setShopConflict(false);
    try {
      const data = await graphql<{ createShop: Shop }>(
        "mutation CreateShop($input: CreateShopInput!) { createShop(input: $input) { id name } }",
        { input: { name: shopName.trim() } },
        token,
      );
      setKnownShop(data.createShop);
      setShopName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Toko belum dapat dibuat.");
      const conflict = cause instanceof ApiError && cause.code === "CONFLICT";
      setShopConflict(conflict);
      if (conflict) setShopLookupAttempt((attempt) => attempt + 1);
    } finally {
      setCreatingShop(false);
    }
  }

  async function updateShop(event: FormEvent) {
    event.preventDefault();
    if (!shop || updatingShop) return;
    setUpdatingShop(true);
    setError("");
    try {
      const data = await graphql<{ updateMyShop: Shop }>(
        "mutation UpdateMyShop($input: UpdateMyShopInput!) { updateMyShop(input: $input) { id name } }",
        { input: { name: updatedShopName.trim() } },
        token,
      );
      setKnownShop(data.updateMyShop);
      setUpdatedShopName(data.updateMyShop.name);
      setShopFormOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Nama toko belum dapat diperbarui.");
    } finally {
      setUpdatingShop(false);
    }
  }

  async function createProduct(event: FormEvent) {
    event.preventDefault();
    if (!shop || creatingProduct) return;
    const productPrice = Number(price);
    const stock = Number(onHand);
    if (
      !name.trim() ||
      !Number.isInteger(productPrice) ||
      productPrice < 0 ||
      productPrice > 2147483647 ||
      !Number.isInteger(stock) ||
      stock < 0 ||
      stock > 2147483647 ||
      (category === "CLOTHING" && !attribute.trim())
    ) {
      setError("Periksa nama, harga, dan stok produk.");
      return;
    }
    let normalizedImageUrl = photoFile ? "" : imageUrl.trim();
    if (normalizedImageUrl) {
      let validUrl = false;
      try {
        const parsed = new URL(normalizedImageUrl);
        validUrl = parsed.protocol === "https:" && !parsed.username && !parsed.password && parsed.href.length <= 2048;
        normalizedImageUrl = parsed.href;
      } catch {
        validUrl = false;
      }
      if (!validUrl) {
        setError("URL foto katalog harus diawali https:// yang valid.");
        return;
      }
    }
    setCreatingProduct(true);
    setError("");
    try {
      if (photoFile) {
        normalizedImageUrl = await uploadProductImage(photoFile, token);
      }
      const input = {
        shopId: shop.id,
        category,
        name: name.trim(),
        price: productPrice,
        onHand: stock,
        ...(category === "FOOD" ? { expiryDate: attribute } : { size: attribute.trim() }),
        ...(normalizedImageUrl ? { imageUrl: normalizedImageUrl } : {}),
      };
      const data = await graphql<{ createProduct: Product }>(
        `mutation CreateProduct($input: CreateProductInput!) { createProduct(input: $input) { ${fields} } }`,
        { input },
        token,
      );
      onProductCreated(data.createProduct);
      setName("");
      setPrice("");
      setOnHand("");
      setAttribute("");
      setImageUrl("");
      clearPhotoFile();
      setProductFormOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Produk belum dapat dibuat.");
    } finally {
      setCreatingProduct(false);
    }
  }

  return (
    <section className="seller-catalog-actions" aria-labelledby="seller-catalog-actions-title">
      <div className="seller-catalog-actions-heading">
        <div>
          <span className="eyebrow">KATALOG TOKO</span>
          <h2 id="seller-catalog-actions-title">{shop ? shop.name : "Buat toko pertama"}</h2>
        </div>
        {shop && <small>ID toko: {shop.id}</small>}
      </div>
      {error && (
        <div className="seller-action-error" role="alert">
          <p>{error}</p>
          {shopConflict && (
            <p>
              Toko sudah terdaftar untuk akun ini. Informasi toko sedang dimuat ulang dari Catalog.
            </p>
          )}
        </div>
      )}
      {loadingShop ? (
        <p role="status">Memuat toko…</p>
      ) : shopLookupError ? (
        <button className="button outline" type="button" onClick={() => setShopLookupAttempt((attempt) => attempt + 1)}>
          Coba muat ulang toko
        </button>
      ) : !shopLoaded ? null : !shop ? (
        <form className="seller-action-form" onSubmit={createShop}>
          <label>
            Nama toko
            <input
              value={shopName}
              onChange={(event) => setShopName(event.target.value)}
              maxLength={120}
              required
              disabled={busy}
            />
          </label>
          <button className="button" type="submit" disabled={busy}>
            {creatingShop ? "Membuat toko…" : "Buat toko"}
          </button>
        </form>
      ) : (
        <>
          <p className="seller-action-description">
            Produk baru akan ditambahkan ke toko ini.
          </p>
          {!shopFormOpen ? (
            <button
              className="button outline"
              type="button"
              onClick={() => { setError(""); setUpdatedShopName(shop.name); setShopFormOpen(true); }}
            >
              Ubah nama toko
            </button>
          ) : (
            <form className="seller-action-form" onSubmit={updateShop}>
              <label>
                Nama toko
                <input
                  value={updatedShopName}
                  onChange={(event) => setUpdatedShopName(event.target.value)}
                  maxLength={120}
                  required
                  disabled={busy}
                />
              </label>
              <button className="button" type="submit" disabled={busy || !updatedShopName.trim()}>
                {updatingShop ? "Menyimpan…" : "Simpan nama toko"}
              </button>
              <button className="button outline" type="button" disabled={busy} onClick={() => setShopFormOpen(false)}>
                Batal
              </button>
            </form>
          )}
          {!productFormOpen ? (
            <button
              className="button"
              type="button"
              onClick={() => { setError(""); setProductFormOpen(true); }}
            >
              Tambah produk
            </button>
          ) : (
            <form className="seller-action-form" onSubmit={createProduct}>
              <label>
                Kategori produk
                <select
                  value={category}
                  onChange={(event) => { setCategory(event.target.value === "CLOTHING" ? "CLOTHING" : "FOOD"); setAttribute(""); }}
                  disabled={busy}
                >
                  <option value="FOOD">Makanan</option>
                  <option value="CLOTHING">Pakaian</option>
                </select>
              </label>
              <label>
                Nama produk baru
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={120}
                  required
                  disabled={busy}
                />
              </label>
              <div className="seller-action-fields">
                <label>
                  Harga (Rp)
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    max="2147483647"
                    step="1"
                    value={price}
                    onChange={(event) => setPrice(event.target.value)}
                    required
                    disabled={busy}
                  />
                </label>
                <label>
                  Stok fisik
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    max="2147483647"
                    step="1"
                    value={onHand}
                    onChange={(event) => setOnHand(event.target.value)}
                    required
                    disabled={busy}
                  />
                </label>
              </div>
              {category === "FOOD" ? (
                <label>
                  Tanggal kedaluwarsa
                  <input
                    type="date"
                    min="0001-01-01"
                    max="9999-12-31"
                    value={attribute}
                    onChange={(event) => setAttribute(event.target.value)}
                    required
                    disabled={busy}
                  />
                </label>
              ) : (
                <label>
                  Ukuran
                  <input
                    value={attribute}
                    onChange={(event) => setAttribute(event.target.value)}
                    maxLength={20}
                    required
                    disabled={busy}
                  />
                </label>
              )}
              <ProductPhotoField
                file={photoFile}
                previewUrl={photoPreviewUrl}
                imageUrl={imageUrl}
                disabled={busy}
                inputLabel="Unggah foto katalog (opsional)"
                onSelectFile={(selected) => {
                  setError("");
                  setPhotoFile(selected);
                  if (selected) setImageUrl("");
                }}
                onRemovePhoto={() => {
                  setError("");
                  clearPhotoFile();
                  setImageUrl("");
                }}
                onImageUrlChange={(value) => setImageUrl(value)}
                onValidationError={(message) => {
                  setError(message);
                  clearPhotoFile();
                }}
              />
              <div className="seller-action-buttons">
                <button
                  className="button outline"
                  type="button"
                  onClick={() => { setError(""); clearPhotoFile(); setProductFormOpen(false); }}
                  disabled={busy}
                >
                  Batal
                </button>
                <button className="button" type="submit" disabled={busy}>
                  {creatingProduct ? "Menambahkan…" : "Simpan produk"}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}

export function SellerDeleteProductButton({
  product,
  token,
  onDeleted,
}: {
  product: Product;
  token: string;
  onDeleted: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    if (deleting || !window.confirm(`Hapus ${product.name}? Produk dengan reservasi aktif tidak dapat dihapus.`)) return;
    setDeleting(true);
    setError("");
    try {
      const data = await graphql<{ deleteProduct: boolean }>(
        "mutation DeleteProduct($id: ID!) { deleteProduct(id: $id) }",
        { id: product.id },
        token,
      );
      if (!data.deleteProduct) throw new Error("Produk tidak dapat dihapus. Muat ulang data lalu coba lagi.");
      onDeleted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Produk belum dapat dihapus.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <span className="seller-delete-action">
      <button
        className="button outline small"
        type="button"
        onClick={remove}
        disabled={deleting}
        aria-label={`Hapus ${product.name}`}
      >
        {deleting ? "Menghapus…" : "Hapus"}
      </button>
      {error && <span role="alert">{error}</span>}
    </span>
  );
}

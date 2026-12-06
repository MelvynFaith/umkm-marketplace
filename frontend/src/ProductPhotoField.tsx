import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { allowedProductImageTypes, maxProductImageBytes } from "./api";

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function urlDisplayName(url: string): string {
  try {
    const parsed = new URL(url);
    const segment = parsed.pathname.split("/").filter(Boolean).at(-1);
    return segment && segment.length <= 60 ? segment : parsed.hostname;
  } catch {
    return "Foto katalog tersimpan";
  }
}

export interface ProductPhotoFieldProps {
  file: File | null;
  previewUrl: string | null;
  existingPhotoUrl?: string | null;
  removeExisting?: boolean;
  imageUrl: string;
  disabled?: boolean;
  inputLabel?: string;
  onSelectFile: (file: File | null) => void;
  onRemovePhoto: () => void;
  onCancelRemove?: () => void;
  onImageUrlChange: (url: string) => void;
  onValidationError: (message: string) => void;
}

export function ProductPhotoField({
  file,
  previewUrl,
  existingPhotoUrl,
  removeExisting = false,
  imageUrl,
  disabled = false,
  inputLabel = "Unggah foto katalog (opsional)",
  onSelectFile,
  onRemovePhoto,
  onCancelRemove,
  onImageUrlChange,
  onValidationError,
}: ProductPhotoFieldProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const trimmedUrl = imageUrl.trim();
  const validHttpsUrl = /^https:\/\//i.test(trimmedUrl) ? trimmedUrl : null;
  const activeSrc =
    file && previewUrl
      ? previewUrl
      : !removeExisting && existingPhotoUrl && (!trimmedUrl || trimmedUrl === existingPhotoUrl)
        ? existingPhotoUrl
        : !removeExisting && validHttpsUrl
          ? validHttpsUrl
          : null;
  const hasPhoto = Boolean(activeSrc);

  const displayName = file
    ? file.name
    : activeSrc
      ? urlDisplayName(activeSrc)
      : removeExisting
        ? "Foto akan dihapus saat disimpan"
        : "Belum ada foto produk";

  function handleSelectedFile(selected: File | null) {
    if (!selected) return;
    if (!allowedProductImageTypes.includes(selected.type as (typeof allowedProductImageTypes)[number])) {
      onValidationError("Format foto harus JPG, PNG, atau WebP.");
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    if (selected.size <= 0 || selected.size > maxProductImageBytes) {
      onValidationError("Ukuran foto maksimal 2 MB.");
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    onSelectFile(selected);
  }

  function onInputChange(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    if (!selected) return;
    handleSelectedFile(selected);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    const selected = event.dataTransfer.files?.[0] ?? null;
    handleSelectedFile(selected);
  }

  function handleRemoveClick() {
    if (inputRef.current) inputRef.current.value = "";
    onRemovePhoto();
  }

  return (
    <div className="photo-field">
      <input
        ref={inputRef}
        className="photo-file-input"
        type="file"
        aria-label={inputLabel}
        accept="image/jpeg,image/png,image/webp"
        onChange={onInputChange}
        disabled={disabled}
      />
      <div className="photo-field-header">
        <div>
          <span className="photo-field-title">Foto Produk</span>
          <p className="photo-field-subtitle">
            Unggah 1 foto terbaik untuk produk Anda (Format JPG/PNG/WEBP, maks. 2MB).
          </p>
        </div>
        <span className={`photo-status-pill${hasPhoto ? " active" : ""}`}>
          {hasPhoto ? "1 / 1 Foto Terpasang" : "0 / 1 Foto"}
        </span>
      </div>

      <div
        className={`photo-field-card seller-photo-preview${dragging ? " dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        {hasPhoto && activeSrc ? (
          <div className="photo-thumb-box">
            <img src={activeSrc} alt={`Pratinjau ${displayName}`} />
          </div>
        ) : (
          <button
            type="button"
            className="photo-dropzone"
            onClick={() => inputRef.current?.click()}
            disabled={disabled}
          >
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M12 16V4m0 0-4 4m4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M4 17v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Pilih Foto</span>
            <small>JPG / PNG / WEBP</small>
          </button>
        )}

        <div className="photo-field-details">
          <p className="photo-file-name" title={displayName}>{displayName}</p>
          <p className="photo-file-meta">
            {file ? `Ukuran file: ${formatFileSize(file.size)} • ` : ""}
            Rasio disarankan 1:1 (Persegi)
          </p>

          <div className="photo-guidelines">
            <strong>Ketentuan Foto Produk:</strong>
            <ul>
              <li>Gunakan pencahayaan yang terang dan latar belakang bersih.</li>
              <li>Produk terlihat jelas tanpa terpotong atau buram.</li>
            </ul>
          </div>

          {(hasPhoto || (removeExisting && existingPhotoUrl && onCancelRemove)) && (
            <div className="photo-actions">
              {hasPhoto && (
                <>
                  <button
                    type="button"
                    className="photo-btn-replace"
                    onClick={() => inputRef.current?.click()}
                    disabled={disabled}
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M21 12a9 9 0 0 0-15.5-6.3L3 8m0-5v5h5" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M3 12a9 9 0 0 0 15.5 6.3L21 16m0 5v-5h-5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    Ganti Foto
                  </button>
                  <button
                    type="button"
                    className="photo-btn-remove"
                    onClick={handleRemoveClick}
                    disabled={disabled}
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M3 6h18m-2 0-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m5 0V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    Hapus Foto
                  </button>
                </>
              )}
              {!hasPhoto && removeExisting && existingPhotoUrl && onCancelRemove && (
                <button
                  type="button"
                  className="photo-btn-replace"
                  onClick={onCancelRemove}
                  disabled={disabled}
                >
                  Batal Hapus
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <label className="photo-url-fallback">
        URL foto katalog (opsional)
        <input
          type="url"
          placeholder="https://contoh.com/foto-produk.jpg"
          value={imageUrl}
          onChange={(event) => onImageUrlChange(event.target.value)}
          maxLength={2048}
          disabled={disabled || Boolean(file) || removeExisting}
        />
        {file && (
          <span className="seller-photo-hint">
            Hapus foto unggahan jika ingin memakai tautan URL foto.
          </span>
        )}
      </label>
    </div>
  );
}

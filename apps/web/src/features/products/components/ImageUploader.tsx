"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { errorFromResponse } from "@/lib/api/errors";
import { photoUrl } from "@inventory/core/images";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_SIZE = 5 * 1024 * 1024;

// Las fotos tomadas con la camara del celular suelen pesar mucho mas de
// MAX_SIZE (varios celulares capturan a 8-20 MB). Las redimensionamos y
// recomprimimos en el navegador antes de subirlas para que casi nunca
// choquen contra el limite, sin que el usuario tenga que preocuparse por eso.
const COMPRESS_MAX_DIMENSION = 1600;
const COMPRESS_QUALITY = 0.82;
const SKIP_COMPRESSION_UNDER_BYTES = 1.5 * 1024 * 1024;

async function compressImageIfNeeded(file: File): Promise<File> {
  if (typeof createImageBitmap !== "function") return file;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // Formato que el navegador no puede decodificar en canvas (p. ej. HEIC
    // en algunos navegadores): dejamos pasar el archivo original tal cual;
    // la validacion de tipo/tamano de mas abajo hace de red de seguridad.
    return file;
  }

  const scale = Math.min(
    COMPRESS_MAX_DIMENSION / bitmap.width,
    COMPRESS_MAX_DIMENSION / bitmap.height,
    1,
  );

  if (scale >= 1 && file.size <= SKIP_COMPRESSION_UNDER_BYTES) {
    bitmap.close();
    return file;
  }

  const targetWidth = Math.max(1, Math.round(bitmap.width * scale));
  const targetHeight = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    return file;
  }
  ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
  bitmap.close();

  const outputType = file.type === "image/png" ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, outputType, COMPRESS_QUALITY),
  );
  if (!blob || blob.size >= file.size) return file;

  const outputName =
    outputType === "image/jpeg" ? file.name.replace(/\.\w+$/, "") + ".jpg" : file.name;
  return new File([blob], outputName, { type: outputType, lastModified: Date.now() });
}

type UploadState = "idle" | "compressing" | "selected" | "uploading" | "error";

interface ImageUploaderProps {
  currentUrl?: string | null;
  productId?: string;
  productVersion?: number;
  onPhotoChange: (photoUrl: string | null) => void;
  photoRef?: React.MutableRefObject<File | null>;
  disabled?: boolean;
}

export function ImageUploader({
  currentUrl,
  productId,
  productVersion,
  onPhotoChange,
  photoRef,
  disabled = false,
}: ImageUploaderProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [state, setState] = useState<UploadState>("idle");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [currentPhotoUrl, setCurrentPhotoUrl] = useState<string | null>(
    currentUrl ?? null,
  );

  useEffect(() => {
    setCurrentPhotoUrl(currentUrl ?? null);
  }, [currentUrl]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, [previewUrl]);

  const validateFile = useCallback(
    (file: File): string | null => {
      if (!ALLOWED_TYPES.includes(file.type)) {
        return "Formato no soportado. Usar JPEG, PNG o WebP";
      }
      if (file.size > MAX_SIZE) {
        return "La imagen no debe superar los 5 MB";
      }
      return null;
    },
    [],
  );

  const uploadPhoto = useCallback(
    async (file: File, signal?: AbortSignal): Promise<{ photo_url: string | null }> => {
      if (!productId) {
        throw new Error("Producto no disponible");
      }

      const formData = new FormData();
      formData.append("file", file);
      if (productVersion !== undefined) {
        formData.append("version", String(productVersion));
      }

      const response = await fetch(`/api/products/${productId}/photo`, {
        method: "POST",
        body: formData,
        signal,
      });

      if (!response.ok) {
        const err = await errorFromResponse(response);
        throw err;
      }

      return response.json();
    },
    [productId, productVersion],
  );

  const deletePhoto = useCallback(
    async (signal?: AbortSignal): Promise<{ photo_url: string | null }> => {
      if (!productId) {
        throw new Error("Producto no disponible");
      }

      const response = await fetch(`/api/products/${productId}/photo`, {
        method: "DELETE",
        signal,
      });

      if (!response.ok) {
        const err = await errorFromResponse(response);
        throw err;
      }

      return response.json();
    },
    [productId],
  );

  const handleUpload = useCallback(
    async (file: File) => {
      if (!productId) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setState("uploading");
      setErrorMessage("");

      try {
        const updated = await uploadPhoto(file, controller.signal);
        if (controller.signal.aborted) return;
        setCurrentPhotoUrl(updated.photo_url);
        setSelectedFile(null);
        if (previewUrlRef.current) {
          URL.revokeObjectURL(previewUrlRef.current);
          previewUrlRef.current = null;
          setPreviewUrl(null);
        }
        setState("idle");
        onPhotoChange(updated.photo_url);
      } catch (error) {
        if (controller.signal.aborted) return;
        setErrorMessage(
          error instanceof Error ? error.message : "No se pudo subir la foto",
        );
        setState("error");
      }
    },
    [productId, onPhotoChange, uploadPhoto],
  );

  // El unico <input type=file> que el <form> envolvente sabe leer al crear
  // un producto (todavia sin id, ver mas abajo) es fileInputRef, porque es
  // el unico con `name`. Sea cual sea el origen del archivo (selector,
  // camara o arrastrar-y-soltar), lo sincronizamos ahi via DataTransfer para
  // que la creacion del producto siempre lo incluya en el FormData nativo.
  const syncCanonicalInput = useCallback((file: File) => {
    if (!fileInputRef.current) return;
    try {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      fileInputRef.current.files = transfer.files;
    } catch {
      // Navegador sin soporte de DataTransfer.items: no deberia pasar en
      // navegadores modernos, pero si pasa, la seleccion directa por el
      // selector de archivos igual funciona (el navegador ya puso el
      // archivo original ahi); solo se pierde la compresion en ese input.
    }
  }, []);

  const processFile = useCallback(
    async (file: File) => {
      setErrorMessage("");
      setState("compressing");

      const optimized = await compressImageIfNeeded(file);

      const validationError = validateFile(optimized);
      if (validationError) {
        setErrorMessage(validationError);
        setState("error");
        return;
      }

      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }

      const objectUrl = URL.createObjectURL(optimized);
      previewUrlRef.current = objectUrl;
      setSelectedFile(optimized);
      setPreviewUrl(objectUrl);
      setState("selected");

      syncCanonicalInput(optimized);
      if (cameraInputRef.current) {
        cameraInputRef.current.value = "";
      }

      if (productId) {
        handleUpload(optimized);
      }
      if (photoRef) {
        photoRef.current = optimized;
      }
    },
    [validateFile, productId, handleUpload, photoRef, syncCanonicalInput],
  );

  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) {
        processFile(file);
      }
    },
    [processFile],
  );

  const handleCameraChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) {
        processFile(file);
      }
    },
    [processFile],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer.files?.[0];
      if (file) {
        processFile(file);
      }
    },
    [processFile],
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedFile(null);
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
      setPreviewUrl(null);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (photoRef) {
      photoRef.current = null;
    }
    setErrorMessage("");
    setState("idle");
  }, [photoRef]);

  const handleRemove = useCallback(async () => {
    if (!productId) {
      clearSelection();
      setCurrentPhotoUrl(null);
      onPhotoChange(null);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setState("uploading");
    setErrorMessage("");

    try {
      await deletePhoto(controller.signal);
      if (controller.signal.aborted) return;
      setCurrentPhotoUrl(null);
      setSelectedFile(null);
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
        setPreviewUrl(null);
      }
      setState("idle");
      onPhotoChange(null);
    } catch (error) {
      if (controller.signal.aborted) return;
      setErrorMessage(
        error instanceof Error ? error.message : "No se pudo quitar la foto",
      );
      setState("error");
    }
  }, [productId, onPhotoChange, deletePhoto, clearSelection]);

  const handleRetry = useCallback(() => {
    if (selectedFile) {
      handleUpload(selectedFile);
    } else {
      clearSelection();
    }
  }, [selectedFile, handleUpload, clearSelection]);

  const hasPhoto = currentPhotoUrl || previewUrl;

  if (disabled) {
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium text-text-strong">Foto</p>
        {currentPhotoUrl ? (
          <div className="relative overflow-hidden rounded-lg border border-app-border">
            <img
              src={photoUrl(currentPhotoUrl, "card")!}
              alt="Foto del producto"
              className="aspect-square w-full object-cover"
            />
          </div>
        ) : (
          <div className="flex aspect-square w-full items-center justify-center rounded-lg border border-dashed border-app-border bg-app-surface-muted">
            <p className="text-sm text-text-muted">Sin foto</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-text-strong">Foto</p>

      {state === "compressing" ? (
        <div className="flex aspect-square w-full items-center justify-center rounded-lg border border-app-border bg-app-surface-muted">
          <div className="flex flex-col items-center gap-2">
            <Loader2 className="h-8 w-8 animate-spin text-brand-700" />
            <p className="text-sm text-text-muted">Optimizando foto…</p>
          </div>
        </div>
      ) : state === "uploading" ? (
        <div className="flex aspect-square w-full items-center justify-center rounded-lg border border-app-border bg-app-surface-muted">
          <div className="flex flex-col items-center gap-2">
            <Loader2 className="h-8 w-8 animate-spin text-brand-700" />
            <p className="text-sm text-text-muted">Subiendo foto…</p>
          </div>
        </div>
      ) : state === "error" ? (
        <div className="space-y-3">
          <Alert variant="error">{errorMessage}</Alert>
          {selectedFile ? (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={handleRetry}>
                Reintentar
              </Button>
              <Button variant="ghost" onClick={clearSelection}>
                Cancelar
              </Button>
            </div>
          ) : (
            <Button
              variant="secondary"
              onClick={() => {
                setState("idle");
                setErrorMessage("");
              }}
            >
              Aceptar
            </Button>
          )}
        </div>
      ) : hasPhoto ? (
        <div className="space-y-3">
          <div className="relative overflow-hidden rounded-lg border border-app-border">
            <img
              src={previewUrl || photoUrl(currentPhotoUrl, "card")!}
              alt={previewUrl ? "Vista previa" : "Foto del producto"}
              className="aspect-square w-full object-cover"
            />
          </div>
          {previewUrl && selectedFile && (
            <p className="truncate text-xs text-text-muted">
              {selectedFile.name}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={() => fileInputRef.current?.click()}
            >
              {previewUrl ? "Cambiar foto" : "Reemplazar foto"}
            </Button>
            <Button variant="danger" onClick={handleRemove}>
              Quitar foto
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInputRef.current?.click(); } }}
            role="button"
            tabIndex={0}
            aria-label="Arrastra una imagen aquí o toca para elegirla"
            className="flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-app-border bg-app-surface-muted transition-colors hover:border-brand-700 hover:bg-app-surface"
          >
            <svg
              className="h-8 w-8 text-text-muted"
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5"
              />
            </svg>
            <p className="text-sm text-text-muted">
              Arrastra una imagen aquí o toca para elegirla
            </p>
            <p className="text-xs text-text-muted">
              JPEG, PNG o WebP &middot; Máx 5 MB
            </p>
          </div>
          <Button
            variant="secondary"
            onClick={() => cameraInputRef.current?.click()}
            className="w-full"
          >
            <svg
              className="h-4 w-4"
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z"
              />
            </svg>
            Tomar foto con la cámara
          </Button>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        name="photo"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleFileInputChange}
        className="hidden"
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture
        onChange={handleCameraChange}
        className="hidden"
      />
    </div>
  );
}

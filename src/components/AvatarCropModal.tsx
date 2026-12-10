import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, RotateCcw, Upload, X, ZoomIn } from 'lucide-react';
import { AlertBanner, ModalShell } from './ui/QuickfireUI';

interface AvatarCropModalProps {
  file: File;
  onCancel: () => void;
  onSave: (croppedBlob: Blob, signal: AbortSignal) => Promise<void>;
}

const PREVIEW_SIZE = 240;
const EXPORT_SIZE = 512;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

function yieldToNextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => window.setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 16);
    }
  });
}

function canvasToBlobWithTimeout(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
  timeoutMs: number = 10_000,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    try {
      canvas.toBlob(
        (blob) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(blob);
        },
        mimeType,
        quality,
      );
    } catch {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(null);
      }
    }
  });
}

async function encodeCroppedAvatarBlob(
  canvas: HTMLCanvasElement,
  sourceMime: string,
): Promise<Blob> {
  const candidates: Array<{ mime: string; quality?: number }> =
    sourceMime === 'image/png'
      ? [
          { mime: 'image/webp', quality: 0.92 },
          { mime: 'image/png' },
          { mime: 'image/jpeg', quality: 0.9 },
          { mime: 'image/jpeg', quality: 0.78 },
        ]
      : [
          { mime: 'image/webp', quality: 0.9 },
          { mime: 'image/jpeg', quality: 0.9 },
          { mime: 'image/jpeg', quality: 0.78 },
          { mime: 'image/png' },
        ];

  for (const candidate of candidates) {
    const blob = await canvasToBlobWithTimeout(
      canvas,
      candidate.mime,
      candidate.quality,
    );
    if (blob && blob.size > 0 && blob.size <= MAX_UPLOAD_BYTES) {
      return blob;
    }
  }

  throw new Error(
    'Unable to encode cropped image under 2 MB. Please try another JPEG, PNG, or WebP file.',
  );
}

export function AvatarCropModal({
  file,
  onCancel,
  onSave,
}: AvatarCropModalProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imgDims, setImgDims] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [isDecoding, setIsDecoding] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const imageElRef = useRef<HTMLImageElement | null>(null);
  const saveAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      saveAbortRef.current?.abort();
      saveAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const objectUrl = URL.createObjectURL(file);
    imageElRef.current = null;
    setImageUrl(objectUrl);
    setImgDims(null);
    setIsDecoding(true);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setError(null);

    const img = new Image();
    const decodeTimeout = window.setTimeout(() => {
      if (cancelled || !mountedRef.current) return;
      cancelled = true;
      setIsDecoding(false);
      setImgDims(null);
      setError('Image took too long to load. Please try another JPEG, PNG, or WebP file.');
    }, 15_000);

    img.onload = () => {
      if (cancelled || !mountedRef.current) return;
      window.clearTimeout(decodeTimeout);
      setIsDecoding(false);
      if (img.naturalWidth < 32 || img.naturalHeight < 32) {
        setError('Please choose an image that is at least 32×32 pixels.');
        setImgDims(null);
        return;
      }
      imageElRef.current = img;
      setImgDims({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      if (cancelled || !mountedRef.current) return;
      window.clearTimeout(decodeTimeout);
      setIsDecoding(false);
      setError('Unable to decode this image. Please try another PNG, JPEG, or WebP file.');
      setImgDims(null);
    };
    img.src = objectUrl;

    return () => {
      cancelled = true;
      window.clearTimeout(decodeTimeout);
      img.onload = null;
      img.onerror = null;
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  const metrics = useMemo(() => {
    if (!imgDims) return null;
    const baseScale = Math.max(
      PREVIEW_SIZE / imgDims.width,
      PREVIEW_SIZE / imgDims.height,
    );
    const activeScale = baseScale * zoom;
    const renderedWidth = imgDims.width * activeScale;
    const renderedHeight = imgDims.height * activeScale;
    const maxOffsetX = Math.max(0, (renderedWidth - PREVIEW_SIZE) / 2);
    const maxOffsetY = Math.max(0, (renderedHeight - PREVIEW_SIZE) / 2);
    return {
      activeScale,
      renderedWidth,
      renderedHeight,
      maxOffsetX,
      maxOffsetY,
    };
  }, [imgDims, zoom]);

  const clampOffset = (
    nextX: number,
    nextY: number,
    currentMetrics = metrics,
  ) => {
    if (!currentMetrics) return { x: 0, y: 0 };
    return {
      x: Math.max(
        -currentMetrics.maxOffsetX,
        Math.min(currentMetrics.maxOffsetX, nextX),
      ),
      y: Math.max(
        -currentMetrics.maxOffsetY,
        Math.min(currentMetrics.maxOffsetY, nextY),
      ),
    };
  };

  useEffect(() => {
    if (!metrics) return;
    setOffset((prev) => clampOffset(prev.x, prev.y, metrics));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, imgDims]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!metrics || isSaving) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic/unsupported pointer capture
    }
    setIsDragging(true);
    dragStartRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      originX: offset.x,
      originY: offset.y,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || !dragStartRef.current || !metrics) return;
    const dx = event.clientX - dragStartRef.current.pointerX;
    const dy = event.clientY - dragStartRef.current.pointerY;
    setOffset(
      clampOffset(
        dragStartRef.current.originX + dx,
        dragStartRef.current.originY + dy,
        metrics,
      ),
    );
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore release errors
      }
    }
    setIsDragging(false);
    dragStartRef.current = null;
  };

  const handleCancelClick = () => {
    saveAbortRef.current?.abort();
    saveAbortRef.current = null;
    onCancel();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        saveAbortRef.current?.abort();
        saveAbortRef.current = null;
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  const handleConfirm = async () => {
    const img = imageElRef.current;
    if (!img || !imgDims || !metrics || isSaving) return;

    setError(null);
    setIsSaving(true);
    const controller = new AbortController();
    saveAbortRef.current = controller;

    try {
      await yieldToNextFrame();
      if (controller.signal.aborted || !mountedRef.current) return;

      const canvas = document.createElement('canvas');
      canvas.width = EXPORT_SIZE;
      canvas.height = EXPORT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Unable to prepare image crop canvas.');
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      const ratio = EXPORT_SIZE / PREVIEW_SIZE;
      const drawW = metrics.renderedWidth * ratio;
      const drawH = metrics.renderedHeight * ratio;
      const drawX = (EXPORT_SIZE - drawW) / 2 + offset.x * ratio;
      const drawY = (EXPORT_SIZE - drawH) / 2 + offset.y * ratio;

      ctx.fillStyle = '#081226';
      ctx.fillRect(0, 0, EXPORT_SIZE, EXPORT_SIZE);
      ctx.drawImage(img, drawX, drawY, drawW, drawH);

      const blob = await encodeCroppedAvatarBlob(canvas, file.type);
      if (controller.signal.aborted || !mountedRef.current) return;

      await onSave(blob, controller.signal);
    } catch (err) {
      if (controller.signal.aborted || !mountedRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(
        err instanceof Error ? err.message : 'Unable to upload profile photo.',
      );
    } finally {
      if (saveAbortRef.current === controller) {
        saveAbortRef.current = null;
      }
      if (mountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  return (
    <ModalShell titleId="avatar-crop-modal-title" maxWidthClassName="max-w-md">
      <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold text-[#60B4FF]">
            <Upload className="h-3.5 w-3.5" />
            <span>Profile Photo</span>
          </div>
          <h2
            id="avatar-crop-modal-title"
            className="mt-1 font-display text-xl font-extrabold text-slate-50"
          >
            Crop &amp; Position Avatar
          </h2>
        </div>
        <button
          type="button"
          onClick={handleCancelClick}
          aria-label="Close photo cropper"
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-5 flex flex-col items-center gap-4">
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{ width: PREVIEW_SIZE, height: PREVIEW_SIZE }}
          className={`relative overflow-hidden rounded-full border-2 border-[#4DA2FF]/65 bg-[#040915] shadow-[0_0_40px_rgba(77,162,255,0.2)] touch-none select-none ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          {isDecoding && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-slate-300">
              <Loader2 className="h-5 w-5 animate-spin text-[#4DA2FF]" />
              <span>Preparing photo...</span>
            </div>
          )}
          {imageUrl && metrics && (
            <img
              src={imageUrl}
              alt="Avatar crop preview"
              draggable={false}
              style={{
                width: metrics.renderedWidth,
                height: metrics.renderedHeight,
                transform: `translate(${(PREVIEW_SIZE - metrics.renderedWidth) / 2 + offset.x}px, ${(PREVIEW_SIZE - metrics.renderedHeight) / 2 + offset.y}px)`,
              }}
              className="pointer-events-none max-w-none select-none"
            />
          )}
        </div>

        <p className="text-xs text-slate-400 text-center">
          Drag image to reposition inside the circular frame.
        </p>

        <div className="w-full space-y-2 rounded-2xl border border-white/[0.08] bg-[#040915]/90 p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <ZoomIn className="h-3.5 w-3.5 text-[#4DA2FF]" />
              <span>Zoom</span>
            </span>
            <span className="font-mono text-slate-400 tabular-nums">
              {zoom.toFixed(1)}×
            </span>
          </div>
          <input
            type="range"
            min={1}
            max={3}
            step={0.05}
            value={zoom}
            disabled={!metrics || isSaving}
            aria-label="Avatar zoom level"
            onChange={(e) => setZoom(Number(e.target.value))}
            className="w-full accent-[#4DA2FF] cursor-pointer disabled:opacity-50"
          />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={!metrics || isSaving}
              onClick={() => {
                setZoom(1);
                setOffset({ x: 0, y: 0 });
              }}
              className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-slate-400 hover:text-slate-100 disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset framing</span>
            </button>
          </div>
        </div>

        {error && <AlertBanner tone="error">{error}</AlertBanner>}

        <div className="flex w-full items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleCancelClick}
            className="inline-flex h-10 cursor-pointer items-center rounded-xl border border-white/[0.12] px-4 text-xs font-semibold text-slate-300 hover:text-slate-100"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSaving || !metrics}
            onClick={() => void handleConfirm()}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-[#4DA2FF] to-[#22D3EE] px-5 text-xs font-extrabold text-[#030712] hover:brightness-110 disabled:opacity-60"
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            <span>{isSaving ? 'Uploading...' : 'Save Profile Photo'}</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

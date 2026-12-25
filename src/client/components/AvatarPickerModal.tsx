import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Camera,
  Check,
  Move,
  RotateCcw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { APPLE_EASE, TAP_SPRING } from '../lib/motion';
import { useSheetSwipeDismiss } from '../lib/useSheetSwipeDismiss';
import {
  AVATAR_ICONS,
  AVATAR_PALETTES,
  formatPresetAvatar,
  MemberAvatar,
  parsePresetAvatar,
  renderCroppedAvatar,
  type AvatarIconId,
} from './MemberAvatar';

const CROP_VIEW_SIZE = 220;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

const INITIAL_ICON_OPTION = AVATAR_ICONS.find((ic) => ic.id === 'initial');
const VECTOR_AVATAR_ICONS = AVATAR_ICONS.filter((ic) => ic.id !== 'initial');

interface CropSource {
  objectUrl: string;
  naturalWidth: number;
  naturalHeight: number;
}

function clampOffset(
  ox: number,
  oy: number,
  naturalWidth: number,
  naturalHeight: number,
  zoom: number
): { x: number; y: number } {
  const baseScale = Math.max(
    CROP_VIEW_SIZE / naturalWidth,
    CROP_VIEW_SIZE / naturalHeight
  );
  const scale = baseScale * zoom;
  const maxX = Math.max(0, (naturalWidth * scale - CROP_VIEW_SIZE) / 2);
  const maxY = Math.max(0, (naturalHeight * scale - CROP_VIEW_SIZE) / 2);
  return {
    x: Math.max(-maxX, Math.min(maxX, ox)),
    y: Math.max(-maxY, Math.min(maxY, oy)),
  };
}

interface Props {
  title?: string;
  displayName: string;
  userId?: string;
  initialAvatar?: string;
  saving?: boolean;
  onClose: () => void;
  onDismissStart?: () => void;
  onSave: (avatar: string) => Promise<void> | void;
}

export function AvatarPickerModal({
  title = '選擇專屬頭像',
  displayName,
  userId,
  initialAvatar = '',
  saving = false,
  onClose,
  onDismissStart,
  onSave,
}: Props) {
  const titleId = useId();
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const [waapiDismissed, setWaapiDismissed] = useState(false);
  const isInitialPhoto = initialAvatar.startsWith('data:image/');
  const initialPreset = parsePresetAvatar(
    initialAvatar,
    userId || displayName
  );

  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(
    isInitialPhoto ? initialAvatar : null
  );
  const [colorId, setColorId] = useState<string>(initialPreset.colorId);
  const [iconId, setIconId] = useState<AvatarIconId>(initialPreset.iconId);
  const [error, setError] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);

  // Interactive crop state when a new photo is selected
  const [cropSource, setCropSource] = useState<CropSource | null>(null);
  const [cropZoom, setCropZoom] = useState(1);
  const [cropOffset, setCropOffset] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const cropImgRef = useRef<HTMLImageElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({
      onClose,
      onDismissStart: () => {
        setWaapiDismissed(true);
        onDismissStart?.();
      },
    });

  const busyRef = useRef(saving || compressing);
  busyRef.current = saving || compressing;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!busyRef.current) {
          dismiss();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [dismiss]);

  // Revoke object URL on unmount or when replaced
  useEffect(() => {
    return () => {
      if (cropSource?.objectUrl) {
        URL.revokeObjectURL(cropSource.objectUrl);
      }
    };
  }, [cropSource]);

  const previewAvatar = photoDataUrl ?? formatPresetAvatar(colorId, iconId);

  function clearCropSource() {
    setCropSource(null);
    setCropZoom(1);
    setCropOffset({ x: 0, y: 0 });
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setError(null);
    setCompressing(true);
    const objectUrl = URL.createObjectURL(file);
    try {
      const dims = await new Promise<{ w: number; h: number }>(
        (resolve, reject) => {
          const probe = new Image();
          probe.onload = () =>
            resolve({ w: probe.naturalWidth, h: probe.naturalHeight });
          probe.onerror = () => reject(new Error('無法讀取這張頭像照片'));
          probe.src = objectUrl;
        }
      );
      if (dims.w <= 0 || dims.h <= 0) {
        throw new Error('圖片尺寸異常，請換一張照片');
      }
      setCropSource({
        objectUrl,
        naturalWidth: dims.w,
        naturalHeight: dims.h,
      });
      setCropZoom(1);
      setCropOffset({ x: 0, y: 0 });
    } catch (err) {
      URL.revokeObjectURL(objectUrl);
      setError(err instanceof Error ? err.message : '無法處理這張圖片');
    } finally {
      input.value = '';
      setCompressing(false);
    }
  }

  function handleZoomChange(nextZoomRaw: number) {
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoomRaw));
    setCropZoom(nextZoom);
    if (cropSource) {
      setCropOffset((prev) =>
        clampOffset(
          prev.x,
          prev.y,
          cropSource.naturalWidth,
          cropSource.naturalHeight,
          nextZoom
        )
      );
    }
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!cropSource) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: cropOffset.x,
      origY: cropOffset.y,
    };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !cropSource) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    setCropOffset(
      clampOffset(
        drag.origX + dx,
        drag.origY + dy,
        cropSource.naturalWidth,
        cropSource.naturalHeight,
        cropZoom
      )
    );
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  }

  async function handleSaveClick() {
    setError(null);
    if (cropSource && cropImgRef.current) {
      setCompressing(true);
      try {
        const baseScale = Math.max(
          CROP_VIEW_SIZE / cropSource.naturalWidth,
          CROP_VIEW_SIZE / cropSource.naturalHeight
        );
        const scale = baseScale * cropZoom;
        const dispW = cropSource.naturalWidth * scale;
        const dispH = cropSource.naturalHeight * scale;
        const vx = (dispW - CROP_VIEW_SIZE) / 2 - cropOffset.x;
        const vy = (dispH - CROP_VIEW_SIZE) / 2 - cropOffset.y;
        const sx = Math.max(0, vx / scale);
        const sy = Math.max(0, vy / scale);
        const sSize = Math.min(
          CROP_VIEW_SIZE / scale,
          cropSource.naturalWidth - sx,
          cropSource.naturalHeight - sy
        );
        const dataUrl = await renderCroppedAvatar(
          cropImgRef.current,
          sx,
          sy,
          sSize,
          160
        );
        await onSave(dataUrl);
      } catch (err) {
        setError(err instanceof Error ? err.message : '裁切圖片失敗');
      } finally {
        setCompressing(false);
      }
      return;
    }
    await onSave(previewAvatar);
  }

  const cropMetrics = cropSource
    ? (() => {
        const baseScale = Math.max(
          CROP_VIEW_SIZE / cropSource.naturalWidth,
          CROP_VIEW_SIZE / cropSource.naturalHeight
        );
        const scale = baseScale * cropZoom;
        const width = cropSource.naturalWidth * scale;
        const height = cropSource.naturalHeight * scale;
        return {
          width,
          height,
          left: (CROP_VIEW_SIZE - width) / 2 + cropOffset.x,
          top: (CROP_VIEW_SIZE - height) / 2 + cropOffset.y,
        };
      })()
    : null;

  const isInitialSelected = !photoDataUrl && iconId === 'initial';

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Outer non-motion backdrop wrapper owned by useSheetSwipeDismiss */}
      <div
        ref={backdropRef}
        className="absolute inset-x-0 -inset-y-24"
        onClick={() => {
          if (!saving && !compressing) dismiss();
        }}
      >
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{
            opacity: 0,
            transition: {
              duration: waapiDismissed || reducedMotion ? 0.01 : 0.18,
              ease: APPLE_EASE,
            },
          }}
          transition={{ duration: reducedMotion ? 0.01 : 0.2, ease: APPLE_EASE }}
          className="apple-sheet-scrim h-full w-full"
        />
      </div>

      {/* Outer non-motion sheet wrapper owned by useSheetSwipeDismiss (zero WAAPI/Framer conflict) */}
      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-md"
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          initial={
            reducedMotion
              ? { opacity: 0 }
              : isDesktop
                ? { opacity: 0, scale: 0.96, y: 8 }
                : { y: '100%' }
          }
          animate={
            reducedMotion
              ? { opacity: 1 }
              : isDesktop
                ? { opacity: 1, scale: 1, y: 0 }
                : { y: 0 }
          }
          exit={
            waapiDismissed || reducedMotion
              ? { opacity: 0, transition: { duration: 0.01 } }
              : isDesktop
                ? {
                    opacity: 0,
                    scale: 0.96,
                    y: 8,
                    transition: { duration: 0.18, ease: APPLE_EASE },
                  }
                : {
                    y: '100%',
                    transition: { duration: 0.22, ease: APPLE_EASE },
                  }
          }
          transition={{
            duration: reducedMotion ? 0.01 : 0.28,
            ease: APPLE_EASE,
          }}
          className="apple-sheet-elevated apple-bottom-sheet flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[28px] border border-b-0 sm:rounded-3xl sm:border-b"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Grabber & Sheet Header (Drag-to-dismiss handle) */}
          <div
            {...handleTouchProps}
            className="shrink-0 px-5 pt-2.5 pb-2 sm:pt-4"
          >
            <div
              className="apple-sheet-grabber mb-2 sm:hidden"
              aria-hidden="true"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 id={titleId} className="text-base font-bold leading-snug">
                  {cropSource ? '調整頭像裁切位置' : title}
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                  {cropSource
                    ? '拖曳照片移動位置，滑動下方滑桿縮放大小'
                    : `分帳與結算時一眼就能認出 ${displayName || '這位成員'}`}
                </p>
              </div>
              <motion.button
                type="button"
                whileTap={TAP_SPRING}
                aria-label="關閉"
                disabled={saving || compressing}
                onClick={dismiss}
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:opacity-85 disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                <X className="h-4 w-4" />
              </motion.button>
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />

          {/* Scrollable Content */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1.5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] space-y-3.5 sm:pb-5">
            <AnimatePresence mode="popLayout" initial={false}>
              {cropSource && cropMetrics ? (
                <motion.div
                  key="avatar-crop"
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{
                    duration: reducedMotion ? 0.01 : 0.16,
                    ease: APPLE_EASE,
                  }}
                  className="flex flex-col items-center gap-3.5 py-0.5"
                >
                  {/* Circular drag-to-crop viewport */}
                  <div
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    className="relative select-none overflow-hidden rounded-full shadow-lg touch-none cursor-grab active:cursor-grabbing"
                    style={{
                      width: `${CROP_VIEW_SIZE}px`,
                      height: `${CROP_VIEW_SIZE}px`,
                      background: 'var(--subtle)',
                      boxShadow: '0 0 0 2px var(--brand)',
                    }}
                  >
                    <img
                      ref={cropImgRef}
                      src={cropSource.objectUrl}
                      alt="調整裁切預覽"
                      draggable={false}
                      className="pointer-events-none max-w-none select-none"
                      style={{
                        position: 'absolute',
                        width: `${cropMetrics.width}px`,
                        height: `${cropMetrics.height}px`,
                        left: `${cropMetrics.left}px`,
                        top: `${cropMetrics.top}px`,
                      }}
                    />
                  </div>

                  <div
                    className="inline-flex items-center gap-1.5 text-xs font-medium"
                    style={{ color: 'var(--muted)' }}
                  >
                    <Move className="h-3.5 w-3.5" />
                    <span>直接拖曳調整裁切中心</span>
                  </div>

                  {/* Zoom controls — crisp 32px circles with 44px hit targets */}
                  <div className="flex w-full max-w-[296px] items-center gap-2.5">
                    <button
                      type="button"
                      aria-label="縮小"
                      onClick={() => handleZoomChange(cropZoom - 0.15)}
                      className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:opacity-85 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    >
                      <ZoomOut className="h-4 w-4" />
                    </button>
                    <input
                      type="range"
                      min={MIN_ZOOM}
                      max={MAX_ZOOM}
                      step={0.02}
                      value={cropZoom}
                      onChange={(e) => handleZoomChange(Number(e.target.value))}
                      aria-label="縮放比例"
                      className="h-2 flex-1 cursor-pointer"
                      style={{ accentColor: 'var(--brand-fill)' }}
                    />
                    <button
                      type="button"
                      aria-label="放大"
                      onClick={() => handleZoomChange(cropZoom + 0.15)}
                      className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:opacity-85 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    >
                      <ZoomIn className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCropZoom(1);
                        setCropOffset({ x: 0, y: 0 });
                      }}
                      className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                      style={{
                        background: 'var(--subtle)',
                        color: 'var(--ink)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      置中重設
                    </button>
                    <button
                      type="button"
                      disabled={compressing}
                      onClick={() => fileInputRef.current?.click()}
                      className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                      style={{
                        background: 'var(--subtle)',
                        color: 'var(--ink)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <Camera className="h-3.5 w-3.5" />
                      換一張
                    </button>
                    <button
                      type="button"
                      onClick={clearCropSource}
                      className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                      style={{
                        background: 'var(--danger-soft)',
                        color: 'var(--danger)',
                      }}
                    >
                      取消裁切
                    </button>
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="avatar-preset"
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{
                    duration: reducedMotion ? 0.01 : 0.16,
                    ease: APPLE_EASE,
                  }}
                  className="space-y-3.5"
                >
                  {/* Live Preview + Upload Photo Action */}
                  <div className="flex flex-col items-center gap-2.5 py-0.5">
                    <MemberAvatar
                      name={displayName || '我'}
                      avatar={previewAvatar}
                      userId={userId}
                      size="xl"
                    />
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={compressing}
                        onClick={() => fileInputRef.current?.click()}
                        className="relative inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-1"
                        style={{
                          background: 'var(--subtle)',
                          color: 'var(--ink)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <Camera
                          className="h-3.5 w-3.5"
                          style={{ color: 'var(--brand-text)' }}
                        />
                        {compressing
                          ? '讀取照片中…'
                          : photoDataUrl
                            ? '換一張照片'
                            : '上傳個人照片'}
                      </button>
                      {photoDataUrl && (
                        <button
                          type="button"
                          onClick={() => setPhotoDataUrl(null)}
                          className="relative inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-1"
                          style={{
                            background: 'var(--danger-soft)',
                            color: 'var(--danger)',
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          改用圖示
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Color Palette Picker (2 balanced rows of 5, 44×44px targets) */}
                  <div className="space-y-1.5">
                    <p
                      className="text-xs font-semibold"
                      style={{ color: 'var(--muted)' }}
                    >
                      專屬代表色
                    </p>
                    <div className="grid grid-cols-5 gap-1">
                      {AVATAR_PALETTES.map((p) => {
                        const selected = !photoDataUrl && colorId === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            aria-label={`代表色：${p.label}`}
                            aria-pressed={selected}
                            title={p.label}
                            onClick={() => {
                              setPhotoDataUrl(null);
                              setColorId(p.id);
                            }}
                            className="mx-auto flex h-11 w-11 items-center justify-center rounded-full transition hover:scale-105 motion-reduce:transition-none cursor-pointer"
                          >
                            <span
                              className="flex h-8 w-8 items-center justify-center rounded-full"
                              style={{
                                background: p.bg,
                                boxShadow: selected
                                  ? `0 0 0 2px var(--sheet-surface), 0 0 0 4px ${p.bg}`
                                  : undefined,
                              }}
                            >
                              {selected && (
                                <Check className="h-4 w-4 text-white" />
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Clean Vector Icon Picker (Initial option + balanced 4×4 grid = 16 icons, zero orphan row) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <p
                        className="text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        圖示樣式
                      </p>
                      {INITIAL_ICON_OPTION && (
                        <button
                          type="button"
                          aria-pressed={isInitialSelected}
                          onClick={() => {
                            setPhotoDataUrl(null);
                            setIconId('initial');
                          }}
                          className="relative inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
                          style={
                            isInitialSelected
                              ? {
                                  background: 'var(--brand-soft)',
                                  color: 'var(--brand-text, var(--brand))',
                                  border: '1px solid var(--brand)',
                                }
                              : {
                                  background: 'var(--subtle)',
                                  color: 'var(--ink)',
                                  border: '1px solid var(--border)',
                                }
                          }
                        >
                          <span className="font-bold">
                            {(displayName || '我').slice(0, 1)}
                          </span>
                          <span>顯示首字</span>
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      {VECTOR_AVATAR_ICONS.map(({ id, label, Icon }) => {
                        const selected = !photoDataUrl && iconId === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            aria-label={`圖示：${label}`}
                            aria-pressed={selected}
                            title={label}
                            onClick={() => {
                              setPhotoDataUrl(null);
                              setIconId(id);
                            }}
                            className="flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-2xl py-1.5 text-[11px] font-medium transition cursor-pointer"
                            style={
                              selected
                                ? {
                                    background: 'var(--brand-soft)',
                                    color: 'var(--brand-text, var(--brand))',
                                    border: '1px solid var(--brand)',
                                  }
                                : {
                                    background: 'var(--subtle)',
                                    color: 'var(--ink)',
                                    border: '1px solid transparent',
                                  }
                            }
                          >
                            {Icon && <Icon className="h-4 w-4" />}
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {error && (
              <p
                className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
                style={{
                  background: 'var(--danger-soft)',
                  color: 'var(--danger)',
                }}
              >
                {error}
              </p>
            )}

            <motion.button
              type="button"
              whileTap={TAP_SPRING}
              disabled={saving || compressing}
              onClick={() => void handleSaveClick()}
              className="btn-soft-brand min-h-[46px] w-full rounded-2xl text-sm font-semibold transition disabled:opacity-45 cursor-pointer"
            >
              {saving || compressing
                ? '處理中…'
                : cropSource
                  ? '套用裁切後的頭像'
                  : '套用這個頭像'}
            </motion.button>
          </div>
        </motion.div>
      </div>
    </div>,
    document.body
  );
}

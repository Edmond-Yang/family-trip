import { useRef, useState } from 'react';
import { Camera, Check, Trash2, X } from 'lucide-react';
import {
  AVATAR_ICONS,
  AVATAR_PALETTES,
  compressAvatarFile,
  formatPresetAvatar,
  MemberAvatar,
  parsePresetAvatar,
  type AvatarIconId,
} from './MemberAvatar';

interface Props {
  title?: string;
  displayName: string;
  userId?: string;
  initialAvatar?: string;
  saving?: boolean;
  onClose: () => void;
  onSave: (avatar: string) => Promise<void> | void;
}

export function AvatarPickerModal({
  title = '選擇專屬頭像',
  displayName,
  userId,
  initialAvatar = '',
  saving = false,
  onClose,
  onSave,
}: Props) {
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const previewAvatar = photoDataUrl ?? formatPresetAvatar(colorId, iconId);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setError(null);
    setCompressing(true);
    try {
      const compressed = await compressAvatarFile(file);
      setPhotoDataUrl(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : '無法處理這張圖片');
    } finally {
      input.value = '';
      setCompressing(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl p-5 shadow-2xl space-y-5 sm:rounded-3xl"
        style={{
          background: 'var(--card)',
          color: 'var(--ink)',
          border: '1px solid var(--border)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold">{title}</h2>
            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              分帳與結算時一眼就能認出 {displayName || '這位成員'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5"
            style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Live Preview + Upload Photo Action */}
        <div className="flex flex-col items-center gap-3 py-1">
          <MemberAvatar
            name={displayName || '我'}
            avatar={previewAvatar}
            userId={userId}
            size="xl"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={compressing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition"
              style={{
                background: 'var(--subtle)',
                color: 'var(--ink)',
                border: '1px solid var(--border)',
              }}
            >
              <Camera className="h-3.5 w-3.5" style={{ color: 'var(--brand)' }} />
              {compressing
                ? '壓縮照片中…'
                : photoDataUrl
                  ? '換一張照片'
                  : '上傳個人照片'}
            </button>
            {photoDataUrl && (
              <button
                type="button"
                onClick={() => setPhotoDataUrl(null)}
                className="inline-flex items-center gap-1 rounded-full px-3 py-2 text-xs font-medium"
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

        {error && (
          <p
            className="rounded-xl px-3 py-2 text-xs"
            style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
          >
            {error}
          </p>
        )}

        {/* Color Palette Picker */}
        <div className="space-y-2">
          <p className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
            專屬代表色
          </p>
          <div className="grid grid-cols-5 gap-2.5 sm:grid-cols-10">
            {AVATAR_PALETTES.map((p) => {
              const selected = !photoDataUrl && colorId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  title={p.label}
                  onClick={() => {
                    setPhotoDataUrl(null);
                    setColorId(p.id);
                  }}
                  className="mx-auto flex h-8 w-8 items-center justify-center rounded-full transition hover:scale-105"
                  style={{
                    background: p.bg,
                    boxShadow: selected
                      ? `0 0 0 2px var(--card), 0 0 0 4px ${p.bg}`
                      : undefined,
                  }}
                >
                  {selected && <Check className="h-4 w-4 text-white" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Clean Vector Icon Picker */}
        <div className="space-y-2">
          <p className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
            圖示樣式 · 或選「文字」顯示首字
          </p>
          <div className="grid grid-cols-6 gap-2">
            {AVATAR_ICONS.map(({ id, label, Icon }) => {
              const selected = !photoDataUrl && iconId === id;
              return (
                <button
                  key={id}
                  type="button"
                  title={label}
                  onClick={() => {
                    setPhotoDataUrl(null);
                    setIconId(id);
                  }}
                  className="flex flex-col items-center justify-center gap-1 rounded-2xl py-2.5 text-[11px] font-medium transition"
                  style={
                    selected
                      ? {
                          background: 'var(--brand-soft)',
                          color: 'var(--brand)',
                          border: '1px solid var(--brand)',
                        }
                      : {
                          background: 'var(--subtle)',
                          color: 'var(--ink)',
                          border: '1px solid transparent',
                        }
                  }
                >
                  {Icon ? (
                    <Icon className="h-4 w-4" />
                  ) : (
                    <span className="text-sm font-bold leading-4">
                      {(displayName || '我').slice(0, 1)}
                    </span>
                  )}
                  <span className="text-[10px]">{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          disabled={saving || compressing}
          onClick={() => void onSave(previewAvatar)}
          className="h-12 w-full rounded-2xl text-sm font-semibold text-white disabled:opacity-45"
          style={{ background: 'var(--brand)' }}
        >
          {saving ? '儲存中…' : '套用這個頭像'}
        </button>
      </div>
    </div>
  );
}

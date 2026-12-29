import React, { useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import { apiUrl } from '../lib/api';

/** Phone photos are often over 5 MB: shrink pictures to 1600px before sending. PDFs go as they are. */
async function shrink(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) return file;
  try {
    const img = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    if (k === 1 && file.size < 1_500_000) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok) => c.toBlob((b) => ok(b ?? file), 'image/jpeg', 0.85));
  } catch { return file; }
}

export const UploadField: React.FC<{ label: string; value: string; pdf?: boolean; onChange: (url: string) => void }> = ({ label, value, pdf = false, onChange }) => {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notImage, setNotImage] = useState(false);
  const send = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setError(null);
    try {
      const blob = await shrink(file);
      const res = await authFetch('/api/staff/media', { method: 'POST', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'The file could not be uploaded.');
      setNotImage(d.mime === 'application/pdf');
      onChange(d.url);
    } catch (e) { setError(e instanceof Error ? e.message : 'The file could not be uploaded.'); }
    finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  const showable = value && !value.startsWith('svg:') && !notImage;
  return (
    <div>
      <div className="text-xs font-semibold text-slate-700">{label}</div>
      <div className="mt-1 flex flex-wrap items-center gap-3">
        {showable && <img src={apiUrl(value)} alt="" onError={() => setNotImage(true)} className="h-20 w-20 rounded-lg border border-slate-200 object-cover" />}
        {value && !showable && <a href={apiUrl(value)} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-[#0284C7]">{value.startsWith('svg:') ? '' : 'Open current file'}</a>}
        <input ref={input} type="file" aria-label={label} accept={pdf ? 'image/jpeg,image/png,image/webp,application/pdf' : 'image/jpeg,image/png,image/webp'} className="sr-only" onChange={(e) => void send(e.target.files?.[0])} />
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#0284C7] px-4 text-sm font-semibold text-[#0284C7] disabled:opacity-50"><ImagePlus className="h-4 w-4" />{busy ? 'Uploading…' : value ? 'Change' : pdf ? 'Upload picture or PDF' : 'Upload picture'}</button>
        {value && <button type="button" onClick={() => { setNotImage(false); onChange(''); }} className="min-h-11 px-2 text-sm font-semibold text-slate-600">Remove</button>}
      </div>
      {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
    </div>
  );
};

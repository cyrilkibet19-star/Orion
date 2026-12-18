import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, Undo2 } from 'lucide-react';

export type SignatureInputType = 'pen' | 'touch' | 'mouse' | 'unknown';

interface Point { x: number; y: number; p: number }

interface Props {
  /** Called with a PNG data URL (transparent background, navy ink), or null when empty. */
  onChange: (png: string | null, inputType: SignatureInputType) => void;
  disabled?: boolean;
}

const OUT_W = 720;
const OUT_H = 240;
const INK = '#0B1F3A';

/**
 * Pointer-events signature pad. Works with a stylus (pressure-sensitive), a finger or a mouse.
 * While a pen is in use, touches from a resting palm are ignored. `touch-action: none` stops the
 * page scrolling while signing.
 */
export const SignaturePad: React.FC<Props> = ({ onChange, disabled }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokes = useRef<Point[][]>([]);
  const current = useRef<Point[] | null>(null);
  const activePointer = useRef<number | null>(null);
  const penSeen = useRef(false);
  const inputType = useRef<SignatureInputType>('unknown');
  const [hasInk, setHasInk] = useState(false);
  const [detected, setDetected] = useState<SignatureInputType>('unknown');

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = INK;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const all = current.current ? [...strokes.current, current.current] : strokes.current;
    for (const stroke of all) {
      if (stroke.length === 1) {
        const pt = stroke[0]!;
        ctx.beginPath();
        ctx.fillStyle = INK;
        ctx.arc(pt.x * width, pt.y * height, (1.2 + pt.p * 2.2) * (width / OUT_W), 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      for (let i = 1; i < stroke.length; i++) {
        const a = stroke[i - 1]!;
        const b = stroke[i]!;
        ctx.beginPath();
        ctx.lineWidth = (1.2 + ((a.p + b.p) / 2) * 3) * (width / OUT_W);
        ctx.moveTo(a.x * width, a.y * height);
        ctx.lineTo(b.x * width, b.y * height);
        ctx.stroke();
      }
    }
  }, []);

  // Size the canvas to its box at device resolution.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const fit = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      draw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [draw]);

  const exportPng = useCallback(() => {
    const all = strokes.current;
    const points = all.reduce((n, s) => n + s.length, 0);
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    for (const s of all) for (const pt of s) {
      minX = Math.min(minX, pt.x); maxX = Math.max(maxX, pt.x);
      minY = Math.min(minY, pt.y); maxY = Math.max(maxY, pt.y);
    }
    // Reject accidental dots and tiny ticks: a signature needs some length.
    const meaningful = points >= 12 && (maxX - minX) * OUT_W > 40;
    setHasInk(meaningful);
    if (!meaningful) {
      onChange(null, inputType.current);
      return;
    }
    const out = document.createElement('canvas');
    out.width = OUT_W;
    out.height = OUT_H;
    const ctx = out.getContext('2d')!;
    ctx.strokeStyle = INK;
    ctx.fillStyle = INK;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of all) {
      if (stroke.length === 1) {
        ctx.beginPath();
        ctx.arc(stroke[0]!.x * OUT_W, stroke[0]!.y * OUT_H, 1.5, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      for (let i = 1; i < stroke.length; i++) {
        const a = stroke[i - 1]!;
        const b = stroke[i]!;
        ctx.beginPath();
        ctx.lineWidth = 1.2 + ((a.p + b.p) / 2) * 3;
        ctx.moveTo(a.x * OUT_W, a.y * OUT_H);
        ctx.lineTo(b.x * OUT_W, b.y * OUT_H);
        ctx.stroke();
      }
    }
    onChange(out.toDataURL('image/png'), inputType.current);
  }, [onChange]);

  const toPoint = (e: React.PointerEvent<HTMLCanvasElement> | PointerEvent): Point => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const pressure = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5;
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
      p: pressure,
    };
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || activePointer.current !== null) return;
    if (e.pointerType === 'pen') penSeen.current = true;
    // Palm rejection: once a pen has been used, ignore finger touches.
    if (e.pointerType === 'touch' && penSeen.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try {
      canvasRef.current!.setPointerCapture(e.pointerId);
    } catch {
      // Capture can fail for synthetic or already-released pointers; drawing still works.
    }
    activePointer.current = e.pointerId;
    const t: SignatureInputType = e.pointerType === 'pen' ? 'pen' : e.pointerType === 'touch' ? 'touch' : e.pointerType === 'mouse' ? 'mouse' : 'unknown';
    inputType.current = t;
    setDetected(t);
    current.current = [toPoint(e)];
    draw();
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointer.current !== e.pointerId || !current.current) return;
    e.preventDefault();
    const native = e.nativeEvent;
    const events = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [];
    for (const ev of events.length ? events : [native]) current.current.push(toPoint(ev));
    draw();
  };

  const finish = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointer.current !== e.pointerId) return;
    activePointer.current = null;
    if (current.current) strokes.current.push(current.current);
    current.current = null;
    draw();
    exportPng();
  };

  const clear = () => {
    strokes.current = [];
    current.current = null;
    setHasInk(false);
    draw();
    onChange(null, inputType.current);
  };
  const undo = () => {
    strokes.current.pop();
    draw();
    exportPng();
  };

  const label: Record<SignatureInputType, string> = {
    pen: 'Stylus detected',
    touch: 'Finger detected',
    mouse: 'Mouse detected',
    unknown: 'Sign with a stylus, finger or mouse',
  };

  return (
    <div className="space-y-2">
      <div className="relative rounded-xl border-2 border-dashed border-slate-300 bg-white">
        <canvas
          ref={canvasRef}
          aria-label="Signature area. Draw your signature with a stylus, finger or mouse."
          className={`block h-44 w-full rounded-xl sm:h-52 ${disabled ? 'opacity-50' : 'cursor-crosshair'}`}
          style={{ touchAction: 'none' }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={finish}
          onPointerCancel={finish}
        />
        {!hasInk && !current.current && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">
            Sign here
          </div>
        )}
        <div className="pointer-events-none absolute bottom-9 left-4 right-4 border-b border-slate-300" />
      </div>
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-500">{label[detected]}</span>
        <div className="flex gap-2">
          <button type="button" onClick={undo} disabled={disabled || !hasInk} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-40">
            <Undo2 className="h-3.5 w-3.5" /> Undo
          </button>
          <button type="button" onClick={clear} disabled={disabled} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-40">
            <Eraser className="h-3.5 w-3.5" /> Clear
          </button>
        </div>
      </div>
    </div>
  );
};

export default SignaturePad;

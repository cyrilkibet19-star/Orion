import React, { useEffect, useState } from 'react';
import { apiUrl } from '../lib/api';
import { ProductVisual } from './BrandMark';
import { chip, kes } from './ui';

export interface JoiningTee { id: number; name: string; description: string; priceKes: number; imageUrl: string; variantsJson: Array<{ size: string }> }
export interface KitChoice { productId: number; size: string }

/** T-shirts Orion offers to new swimmers. null while loading, empty when there is none to choose. */
export function useJoiningTees(): JoiningTee[] | null {
  const [tees, setTees] = useState<JoiningTee[] | null>(null);
  useEffect(() => {
    fetch(apiUrl('/api/public/catalog')).then((r) => r.json()).then((d) => setTees((d.products ?? []).filter((p: { joiningTee?: boolean }) => p.joiningTee))).catch(() => setTees([]));
  }, []);
  return tees;
}
export const kitOk = (tees: JoiningTee[] | null, kit: KitChoice | null | undefined) => !tees?.length || tees.some((t) => t.id === kit?.productId && t.variantsJson.some((v) => v.size === kit.size));

export const KitPicker: React.FC<{ tees: JoiningTee[]; name: string; value: KitChoice | null | undefined; onChange: (k: KitChoice) => void }> = ({ tees, name, value, onChange }) => {
  const tee = tees.find((t) => t.id === value?.productId);
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-semibold text-[#0B1F3A]">{name}'s joining t-shirt</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {tees.map((t) => (
          <button key={t.id} type="button" aria-pressed={tee?.id === t.id} onClick={() => onChange({ productId: t.id, size: t.variantsJson.length === 1 ? t.variantsJson[0]!.size : t.id === value?.productId ? value.size : '' })}
            className={`flex items-center gap-3 rounded-xl border bg-white p-2 text-left ${tee?.id === t.id ? 'border-[#0284C7] ring-1 ring-[#0284C7]' : 'border-slate-200'}`}>
            <ProductVisual imageUrl={t.imageUrl} alt="" className="h-16 w-16 shrink-0 overflow-hidden rounded-lg" />
            <span className="min-w-0"><span className="block text-sm font-semibold text-[#0B1F3A]">{t.name}</span><span className="text-xs text-slate-600">{kes(t.priceKes)}</span></span>
          </button>
        ))}
      </div>
      {tee && tee.variantsJson.length > 1 && (
        <div role="group" aria-label={`T-shirt size for ${name}`} className="flex flex-wrap gap-2">
          {tee.variantsJson.map((v) => <button key={v.size} type="button" aria-pressed={value?.size === v.size} className={chip(value?.size === v.size)} onClick={() => onChange({ productId: tee.id, size: v.size })}>{v.size}</button>)}
        </div>
      )}
    </fieldset>
  );
};

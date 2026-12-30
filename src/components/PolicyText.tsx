import React from 'react';
import type { PolicySection } from '../shared/policies';

/** Lines starting "- " become bullets, everything else is a paragraph. */
export const PolicyBody: React.FC<{ body: string }> = ({ body }) => {
  const blocks: Array<{ list: boolean; lines: string[] }> = [];
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const list = line.startsWith('- ');
    const last = blocks[blocks.length - 1];
    if (last && list && last.list) last.lines.push(line.slice(2)); else blocks.push({ list, lines: [list ? line.slice(2) : line] });
  }
  return <div className="space-y-2 text-sm leading-relaxed text-slate-700">{blocks.map((b, i) => (b.list ? <ul key={i} className="list-disc space-y-1.5 pl-5">{b.lines.map((l, k) => <li key={k}>{l}</li>)}</ul> : <p key={i}>{b.lines[0]}</p>))}</div>;
};
export const PolicyDocument: React.FC<{ sections: PolicySection[] }> = ({ sections }) => (
  <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white px-4 sm:px-6">
    {sections.map((s, i) => (
      <details key={s.id} id={`policy-${s.id}`} open={i === 0} className="py-1">
        <summary className="flex min-h-12 cursor-pointer items-center font-display text-base font-bold text-[#0B1F3A]">{i + 1}. {s.title}</summary>
        <div className="pb-4"><PolicyBody body={s.body} /></div>
      </details>
    ))}
  </div>
);

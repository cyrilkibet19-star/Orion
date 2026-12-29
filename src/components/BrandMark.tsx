import React from 'react';
import { apiUrl } from '../lib/api';

export const OrionCrest: React.FC<{ className?: string }> = ({ className = 'h-7 w-7' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <rect width="64" height="64" rx="14" fill="#0B1F3A" />
    <path
      d="M14 40C22 33 32 32 42 37C47 39 51 38 54 36"
      stroke="#06B6D4"
      strokeWidth="3"
      strokeLinecap="round"
    />
    <path
      d="M11 46C21 40 32 40 43 45C48 47 52 46 55 44"
      stroke="#0284C7"
      strokeWidth="2.4"
      strokeLinecap="round"
    />
    <path
      d="M18 28C23 15 37 11 47 19"
      stroke="#0284C7"
      strokeWidth="2"
      strokeLinecap="round"
    />
    <circle cx="32" cy="18" r="2.2" fill="#FFFFFF" />
    <circle cx="38" cy="23" r="1.8" fill="#06B6D4" />
    <circle cx="27" cy="24.5" r="1.6" fill="#38BDF8" />
    <path d="M32 18L38 23L27 24.5L32 18Z" stroke="#38BDF8" strokeWidth="1" />
    <circle cx="42" cy="29" r="3.4" fill="#0B1F3A" stroke="#06B6D4" strokeWidth="1.8" />
    <path
      d="M22 33L31 29L39 31.5"
      stroke="#FFFFFF"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const ProductVisual: React.FC<{
  imageUrl: string;
  alt: string;
  className?: string;
}> = ({ imageUrl, alt, className = 'w-full h-56' }) => {
  if (imageUrl === 'svg:cap') {
    return (
      <div
        className={`${className} flex items-center justify-center bg-gradient-to-br from-[#0B1F3A] via-[#102E52] to-[#0284C7]/40 p-6`}
      >
        <svg viewBox="0 0 180 130" className="h-36 w-auto" role="img" aria-label={alt}>
          <path
            d="M25 96C25 48 54 18 92 18C130 18 156 48 156 96C140 104 114 106 90 106C66 106 41 104 25 96Z"
            fill="#0F2A4D"
            stroke="#06B6D4"
            strokeWidth="3"
          />
          <path d="M27 92C56 101 124 101 154 92" stroke="#0284C7" strokeWidth="5" strokeLinecap="round" />
          <circle cx="92" cy="48" r="3.5" fill="#FFFFFF" />
          <circle cx="105" cy="59" r="3" fill="#06B6D4" />
          <circle cx="80" cy="61" r="2.5" fill="#38BDF8" />
          <path d="M92 48L105 59L80 61L92 48Z" stroke="#38BDF8" strokeWidth="1.5" />
          <path d="M62 76C78 70 104 70 120 76" stroke="#06B6D4" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      </div>
    );
  }

  if (imageUrl === 'svg:kickboard') {
    return (
      <div
        className={`${className} flex items-center justify-center bg-gradient-to-br from-slate-900 via-[#0B1F3A] to-cyan-950 p-6`}
      >
        <svg viewBox="0 0 180 130" className="h-36 w-auto" role="img" aria-label={alt}>
          <path
            d="M52 18C52 12 68 8 90 8C112 8 128 12 128 18L134 102C134 112 114 118 90 118C66 118 46 112 46 102L52 18Z"
            fill="#0284C7"
            stroke="#38BDF8"
            strokeWidth="3"
          />
          <rect x="64" y="34" width="18" height="10" rx="5" fill="#0B1F3A" />
          <rect x="98" y="34" width="18" height="10" rx="5" fill="#0B1F3A" />
          <path d="M64 78C78 72 102 72 116 78" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
          <path d="M68 90C80 86 100 86 112 90" stroke="#06B6D4" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      </div>
    );
  }

  if (!imageUrl) return <div className={`${className} flex items-center justify-center bg-slate-100`} role="img" aria-label={alt}><OrionCrest className="h-14 w-14 opacity-40" /></div>;
  return (
    <div className={`${className} relative overflow-hidden bg-[#0B1F3A]`}>
      <img
        src={apiUrl(imageUrl)}
        alt={alt}
        referrerPolicy="no-referrer"
        className="h-full w-full object-cover"
      />
    </div>
  );
};

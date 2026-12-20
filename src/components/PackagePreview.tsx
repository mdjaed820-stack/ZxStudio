import { useEffect, useState } from 'react';
import { isSafeBrandAssetUrl } from '../../lib/types';
import { getPackagePreviewImage } from '../data/previews';

interface PackagePreviewProps {
  projectId: string;
  slug: string;
  name: string;
  version?: string;
  thumbnailUrl?: string | null;
  variant?: 'card' | 'thumb';
  className?: string;
}

export function PackagePreview({
  projectId,
  slug,
  name,
  version,
  thumbnailUrl,
  variant = 'card',
  className = '',
}: PackagePreviewProps) {
  const customSrc = thumbnailUrl && isSafeBrandAssetUrl(thumbnailUrl) ? thumbnailUrl : null;
  const src = customSrc ?? getPackagePreviewImage(projectId, slug);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const showImage = Boolean(src) && !failed;

  return (
    <div
      className={`relative aspect-video w-full overflow-hidden bg-[#070911] ${className}`}
    >
      {showImage && src ? (
        <img
          src={src}
          alt={`${name} dark interface preview`}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={`h-full w-full object-cover object-top transition-transform duration-500 ease-out ${
            variant === 'card' ? 'group-hover:scale-[1.03]' : ''
          }`}
        />
      ) : (
        <div
          aria-hidden="true"
          className="h-full w-full flex flex-col justify-between p-4 bg-gradient-to-br from-[#11162a] via-[#0a0d18] to-[#06070d]"
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] tracking-wider uppercase text-indigo-300/80">
              {slug}
            </span>
            {version && (
              <span className="font-mono text-[10px] text-slate-400">v{version}</span>
            )}
          </div>
          <div className="space-y-2">
            <div className="h-2.5 w-2/5 rounded bg-indigo-400/25" />
            <div className="h-2 w-4/5 rounded bg-white/10" />
            <div className="grid grid-cols-3 gap-2 pt-1">
              <div className="h-8 rounded border border-white/10 bg-white/[0.03]" />
              <div className="h-8 rounded border border-white/10 bg-white/[0.03]" />
              <div className="h-8 rounded border border-indigo-400/20 bg-indigo-500/10" />
            </div>
          </div>
        </div>
      )}

      {/* Subtle obsidian edge vignette so imagery melts cleanly into the card */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 ${
          variant === 'card'
            ? 'bg-gradient-to-t from-[#0b0e18] via-[#0b0e18]/20 to-transparent'
            : 'bg-gradient-to-t from-black/45 via-transparent to-transparent'
        }`}
      />
    </div>
  );
}

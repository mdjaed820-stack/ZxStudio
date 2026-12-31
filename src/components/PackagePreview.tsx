import { useEffect, useRef, useState } from 'react';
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
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    const imgEl = imgRef.current;
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [src]);

  const showImage = Boolean(src) && !failed;
  const imgWidth = variant === 'thumb' ? 160 : 640;
  const imgHeight = variant === 'thumb' ? 90 : 360;

  return (
    <div
      className={`relative aspect-video w-full overflow-hidden bg-[#0b0c12] ${className}`}
    >
      {showImage && src ? (
        <>
          {!loaded && (
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-[#0b0c12] animate-pulse"
            >
              <div className="h-full w-full bg-gradient-to-br from-indigo-500/[0.08] via-white/[0.03] to-transparent" />
            </div>
          )}
          <img
            ref={imgRef}
            src={src}
            alt={`${name} dark interface preview`}
            width={imgWidth}
            height={imgHeight}
            loading="lazy"
            decoding="async"
            fetchPriority="low"
            referrerPolicy="no-referrer"
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={`h-full w-full object-cover object-top transition-[opacity,transform] duration-500 ease-out ${
              loaded ? 'opacity-100' : 'opacity-0'
            } ${variant === 'card' ? 'group-hover:scale-[1.03]' : ''}`}
          />
        </>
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

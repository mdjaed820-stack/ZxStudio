import { memo } from 'react';

type HoloMarkStyle = '02' | '10';

interface HoloMarkSpec {
  id: string;
  style: HoloMarkStyle;
  label: string;
  positionClass: string;
  sizeClass: string;
  opacityClass: string;
  animClass: string;
  frameToneClass: string;
  viewBox: string;
}

/**
 * Only 2 subtle ambient ZX wireframe watermarks tucked into the lower corners
 * at low opacity (0.14–0.16) so the center hero headline remains completely clean.
 */
const HOLO_MARKS: HoloMarkSpec[] = [
  {
    id: 'zx-holo-02',
    style: '02',
    label: 'ZxStudio Style 02 Faceted ZX Watermark',
    positionClass: 'bottom-[20%] left-[2%] sm:left-[5%]',
    sizeClass: 'w-[92px] h-[92px] sm:w-[116px] sm:h-[116px]',
    opacityClass: 'opacity-[0.14]',
    animClass: 'zx-mark-float-1',
    frameToneClass: 'border-cyan-400/35',
    viewBox: '0 0 120 120',
  },
  {
    id: 'zx-holo-10',
    style: '10',
    label: 'ZxStudio Style 10 Isometric Wireframe ZX Watermark',
    positionClass: 'bottom-[8%] right-[4%] sm:right-[9%]',
    sizeClass: 'w-[98px] h-[98px] sm:w-[122px] sm:h-[122px]',
    opacityClass: 'opacity-[0.16]',
    animClass: 'zx-mark-float-5',
    frameToneClass: 'border-purple-400/30',
    viewBox: '0 0 120 120',
  },
];

function MarkVector({
  style,
  stroke,
  secondaryStroke,
}: {
  style: HoloMarkStyle;
  stroke: string;
  secondaryStroke: string;
}) {
  if (style === '02') {
    return (
      <>
        <polygon
          points="60,8 104,32 104,88 60,112 16,88 16,32"
          fill="none"
          stroke={secondaryStroke}
          strokeWidth="1.15"
        />
        <polygon
          points="60,20 92,38 92,82 60,100 28,82 28,38"
          fill="none"
          stroke={secondaryStroke}
          strokeWidth="0.8"
          strokeDasharray="3 3"
        />
        <path
          d="M60 8 L60 20 M104 32 L92 38 M104 88 L92 82 M60 112 L60 100 M16 88 L28 82 M16 32 L28 38"
          fill="none"
          stroke={secondaryStroke}
          strokeWidth="0.85"
        />
        <path
          d="M32 43 L56 43 L35 77 L58 77 M65 43 L89 77 M89 43 L65 77"
          fill="none"
          stroke={stroke}
          strokeWidth="1.65"
          strokeLinecap="square"
          strokeLinejoin="bevel"
        />
        <polygon
          points="60,54 64,60 60,66 56,60"
          fill="none"
          stroke={stroke}
          strokeWidth="0.95"
        />
      </>
    );
  }

  /* Style 10: Isometric wireframe cube-lattice + extruded ZX */
  return (
    <>
      <polygon
        points="60,10 104,35 104,85 60,110 16,85 16,35"
        fill="none"
        stroke={secondaryStroke}
        strokeWidth="1.15"
      />
      <path
        d="M16 35 L60 60 L104 35 M60 60 L60 110"
        fill="none"
        stroke={secondaryStroke}
        strokeWidth="0.85"
      />
      <path
        d="M60 10 L60 60 M16 85 L60 60 L104 85"
        fill="none"
        stroke={secondaryStroke}
        strokeWidth="0.7"
        strokeDasharray="3 3"
      />
      <path
        d="M28 48 L52 38 L30 76 L54 66 M66 38 L92 76 M92 48 L66 66"
        fill="none"
        stroke={stroke}
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  );
}

function HoloMark3D({ spec }: { spec: HoloMarkSpec }) {
  return (
    <div
      className={`zx-mark-scene absolute ${spec.positionClass} ${spec.sizeClass} ${spec.opacityClass}`}
      aria-label={spec.label}
    >
      <div className={`zx-mark-3d ${spec.animClass}`}>
        <svg
          viewBox={spec.viewBox}
          className="zx-mark-plane zx-mark-plane-back"
          aria-hidden="true"
        >
          <MarkVector
            style={spec.style}
            stroke="rgba(168, 85, 247, 0.7)"
            secondaryStroke="rgba(168, 85, 247, 0.35)"
          />
        </svg>

        <div
          className={`zx-mark-plane zx-mark-plane-mid rounded-xl border ${spec.frameToneClass} bg-indigo-500/[0.02]`}
        >
          <svg viewBox={spec.viewBox} className="w-full h-full" aria-hidden="true">
            <MarkVector
              style={spec.style}
              stroke="rgba(129, 140, 248, 0.8)"
              secondaryStroke="rgba(99, 102, 241, 0.4)"
            />
          </svg>
        </div>

        <svg
          viewBox={spec.viewBox}
          className="zx-mark-plane zx-mark-plane-front"
          aria-hidden="true"
        >
          <MarkVector
            style={spec.style}
            stroke="rgba(56, 189, 248, 0.88)"
            secondaryStroke="rgba(56, 189, 248, 0.42)"
          />
        </svg>
      </div>
    </div>
  );
}

export const ZxStudioHoloMarks = memo(function ZxStudioHoloMarks() {
  return (
    <>
      {HOLO_MARKS.map((spec) => (
        <HoloMark3D key={spec.id} spec={spec} />
      ))}
    </>
  );
});

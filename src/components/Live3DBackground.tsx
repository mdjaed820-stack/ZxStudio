import { memo } from 'react';
import { ZxStudioHoloMarks } from './ZxStudioHoloMarks';

interface CubeSpec {
  id: string;
  size: number;
  positionClass: string;
  tone: 'cyan' | 'purple';
  animClass: string;
  opacityClass: string;
}

/**
 * 3 calm 6-face wireframe cubes pushed cleanly toward the outer edges/corners
 * so the center headline stays crisp and uncluttered on mobile and desktop.
 */
const CUBE_SPECS: CubeSpec[] = [
  {
    id: 'cube-top-right',
    size: 64,
    positionClass: 'top-[8%] right-[3%] sm:right-[5%]',
    tone: 'cyan',
    animClass: 'zx-cube-spin-2',
    opacityClass: 'opacity-60',
  },
  {
    id: 'cube-mid-left',
    size: 48,
    positionClass: 'top-[54%] left-[2%] sm:left-[4%]',
    tone: 'purple',
    animClass: 'zx-cube-spin-3',
    opacityClass: 'opacity-55',
  },
  {
    id: 'cube-bottom-right',
    size: 58,
    positionClass: 'bottom-[17%] right-[4%] sm:right-[7%]',
    tone: 'cyan',
    animClass: 'zx-cube-spin-4',
    opacityClass: 'opacity-60',
  },
];

function WireframeCube({ spec }: { spec: CubeSpec }) {
  const half = spec.size / 2;
  const toneClass = spec.tone === 'cyan' ? 'zx-face-cyan' : 'zx-face-purple';
  const faceSize = { width: spec.size, height: spec.size };

  return (
    <div
      className={`zx-cube-scene absolute ${spec.positionClass} ${spec.opacityClass}`}
      style={faceSize}
    >
      <div className={`zx-cube ${spec.animClass}`}>
        <span
          className={`zx-cube-face ${toneClass}`}
          style={{ ...faceSize, transform: `translateZ(${half}px)` }}
        />
        <span
          className={`zx-cube-face ${toneClass}`}
          style={{ ...faceSize, transform: `rotateY(180deg) translateZ(${half}px)` }}
        />
        <span
          className={`zx-cube-face ${toneClass}`}
          style={{ ...faceSize, transform: `rotateY(90deg) translateZ(${half}px)` }}
        />
        <span
          className={`zx-cube-face ${toneClass}`}
          style={{ ...faceSize, transform: `rotateY(-90deg) translateZ(${half}px)` }}
        />
        <span
          className={`zx-cube-face ${toneClass}`}
          style={{ ...faceSize, transform: `rotateX(90deg) translateZ(${half}px)` }}
        />
        <span
          className={`zx-cube-face ${toneClass}`}
          style={{ ...faceSize, transform: `rotateX(-90deg) translateZ(${half}px)` }}
        />
      </div>
    </div>
  );
}

/**
 * Calm, luxurious GPU-accelerated CSS 3D live background (zero WebGL, zero JS loops).
 * Pairs a smooth advancing 3D perspective wireframe grid floor with 3 corner-framed
 * 6-face wireframe cubes and 2 quiet lower-corner ZX holographic watermarks.
 */
export const Live3DBackground = memo(function Live3DBackground() {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden bg-[#060714]"
    >
      {/* Subtle unblurred cosmic depth gradients */}
      <div className="zx-3d-horizon-glow absolute inset-0 opacity-85" />

      {/* Single quiet, wide tilted orbital halo (softened so it never fights hero copy) */}
      <div className="zx-orbit-stage absolute top-[2%] left-1/2 -translate-x-1/2 w-[380px] h-[380px] sm:w-[580px] sm:h-[580px] opacity-35">
        <div className="zx-orbit-ring zx-orbit-ring-primary">
          <span className="zx-orbit-node zx-orbit-node-cyan" />
        </div>
      </div>

      {/* 3D Perspective Moving Cyber Grid Floor (Lower Half) */}
      <div className="zx-3d-floor-viewport">
        <div className="zx-3d-floor-plane">
          <div className="zx-3d-floor-grid" />
        </div>
      </div>

      {/* Subtle Horizon Line separating upper cosmos & 3D cyber floor */}
      <div className="zx-3d-horizon-line absolute inset-x-0 top-[42vh] h-px opacity-75" />

      {/* 3 Outer-Edge 6-Face CSS preserve-3d Rotating Wireframe Cubes */}
      {CUBE_SPECS.map((spec) => (
        <WireframeCube key={spec.id} spec={spec} />
      ))}

      {/* 2 Low-Opacity Ambient ZX Holographic Watermarks in Lower Corners */}
      <ZxStudioHoloMarks />

      {/* Subtle top beam accent */}
      <div className="awd-top-beam absolute top-0 left-1/4 h-px w-1/2" />
    </div>
  );
});

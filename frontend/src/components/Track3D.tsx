"use client";

/**
 * The 3D track (F9.3): three.js through react-three-fiber. Loaded only in the
 * browser, on demand (TrackView imports it with next/dynamic), so its ~200 KB
 * never weighs on other pages.
 *
 * The tarmac ribbon sits on a red curtain that fades to the ground, so the
 * climbs read at a glance; kerbs mark the numbered turns, whose labels are
 * DOM elements placed over the canvas each frame (crisp Titillium text, no
 * font loading in WebGL). Orbit controls: drag to turn, scroll or pinch to
 * zoom. A slow turn until the first touch, unless reduced motion is asked for.
 */

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  GridHelper,
  Vector3,
  type PerspectiveCamera,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import {
  SCENE_SIZE,
  TRACK_COLORS,
  cornerAnchors,
  curtain,
  kerbs,
  ribbon,
  scenePoints,
  startLine,
  type CircuitLayout,
  type Point3,
  type Strip,
} from "@/lib/track";

export type CameraView = "three-quarter" | "low" | "high";

/** Camera elevation above the ground, by view. */
const VIEW_ELEVATION_DEG: Record<CameraView, number> = {
  "three-quarter": 38,
  low: 22,
  high: 62,
};
/** The camera starts south-east of the circuit, looking north-west. */
const START_AZIMUTH_DEG = 35;
const AUTO_ROTATE_SPEED = 0.5;

export interface Track3DProps {
  layout: CircuitLayout;
  exaggeration: number;
  view: CameraView;
  showLabels: boolean;
  autoRotate: boolean;
  /** Bumped by the parent's "Reset view" button. */
  resetKey: number;
  onContextLost?: () => void;
}

function geometry(strip: Strip): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(strip.positions, 3));
  g.setAttribute("color", new BufferAttribute(strip.colors, 4));
  g.setIndex(new BufferAttribute(strip.indices, 1));
  return g;
}

function StripMesh({
  strip,
  transparent = false,
}: {
  strip: Strip;
  transparent?: boolean;
}) {
  const g = useMemo(() => geometry(strip), [strip]);
  useEffect(() => () => g.dispose(), [g]);
  return (
    <mesh geometry={g}>
      <meshBasicMaterial
        vertexColors
        side={DoubleSide}
        transparent={transparent}
        depthWrite={!transparent}
      />
    </mesh>
  );
}

function Ground() {
  const grid = useMemo(() => {
    const helper = new GridHelper(
      SCENE_SIZE * 1.4,
      14,
      TRACK_COLORS.ground,
      TRACK_COLORS.ground,
    );
    helper.position.y = -0.05;
    return helper;
  }, []);
  useEffect(() => () => grid.dispose(), [grid]);
  return <primitive object={grid} />;
}

function cameraStart(view: CameraView, centreY: number): Vector3 {
  const elevation = (VIEW_ELEVATION_DEG[view] * Math.PI) / 180;
  const azimuth = (START_AZIMUTH_DEG * Math.PI) / 180;
  // Far enough that the longest side stays in frame as the track turns.
  const distance = SCENE_SIZE * 1.5;
  return new Vector3(
    distance * Math.cos(elevation) * Math.sin(azimuth),
    centreY + distance * Math.sin(elevation),
    distance * Math.cos(elevation) * Math.cos(azimuth),
  );
}

function Controls({
  view,
  centreY,
  autoRotate,
  resetKey,
}: {
  view: CameraView;
  centreY: number;
  autoRotate: boolean;
  resetKey: number;
}) {
  const { camera, gl } = useThree();
  const controls = useRef<OrbitControls | null>(null);
  const rotating = useRef(autoRotate);

  useEffect(() => {
    const c = new OrbitControls(camera, gl.domElement);
    c.enableDamping = true;
    c.enablePan = false;
    c.minDistance = SCENE_SIZE * 0.35;
    c.maxDistance = SCENE_SIZE * 2.2;
    c.maxPolarAngle = (82 * Math.PI) / 180; // never below the ground
    c.autoRotateSpeed = AUTO_ROTATE_SPEED;
    // The first touch stops the slow turn (until "Reset view").
    const stop = () => {
      rotating.current = false;
    };
    c.addEventListener("start", stop);
    controls.current = c;
    return () => {
      c.removeEventListener("start", stop);
      c.dispose();
      controls.current = null;
    };
  }, [camera, gl]);

  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    camera.position.copy(cameraStart(view, centreY));
    c.target.set(0, centreY, 0);
    c.update();
    rotating.current = autoRotate;
  }, [camera, view, centreY, autoRotate, resetKey]);

  useFrame(() => {
    const c = controls.current;
    if (!c) return;
    c.autoRotate = rotating.current;
    c.update();
  });
  return null;
}

/** Places each turn's label (a DOM element) over its apex every frame. */
function LabelTracker({
  anchors,
  labels,
}: {
  anchors: Point3[];
  labels: React.RefObject<(HTMLSpanElement | null)[]>;
}) {
  const { camera, size } = useThree();
  const v = useMemo(() => new Vector3(), []);
  useFrame(() => {
    anchors.forEach(([x, y, z], i) => {
      const el = labels.current?.[i];
      if (!el) return;
      v.set(x, y, z).project(camera as PerspectiveCamera);
      const behind = v.z > 1;
      const sx = ((v.x + 1) / 2) * size.width;
      const sy = ((1 - v.y) / 2) * size.height;
      el.style.transform = `translate(-50%, -50%) translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
      el.style.visibility = behind ? "hidden" : "visible";
    });
  });
  return null;
}

export default function Track3D({
  layout,
  exaggeration,
  view,
  showLabels,
  autoRotate,
  resetKey,
  onContextLost,
}: Track3DProps) {
  const scene = useMemo(() => {
    const pts = scenePoints(layout, exaggeration);
    const ys = pts.map((p) => p[1]);
    return {
      ribbon: ribbon(pts),
      kerbs: kerbs(pts, layout.corners),
      curtain: layout.elevation.flat ? null : curtain(pts),
      start: startLine(pts),
      anchors: cornerAnchors(pts, layout.corners),
      centreY: (Math.min(...ys) + Math.max(...ys)) / 2,
    };
  }, [layout, exaggeration]);
  const labels = useRef<(HTMLSpanElement | null)[]>([]);

  // Pause rendering while the view is scrolled off screen.
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(entry.isIntersecting),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={box} className="absolute inset-0">
      <Canvas
        frameloop={visible ? "always" : "never"}
        dpr={[1, 2]}
        camera={{ fov: 40, near: 0.5, far: SCENE_SIZE * 10 }}
        gl={{ antialias: true, powerPreference: "low-power" }}
        onCreated={({ gl }) => {
          gl.setClearColor(0x000000, 0);
          gl.domElement.addEventListener("webglcontextlost", () => onContextLost?.());
        }}
        aria-hidden="true"
      >
        <Ground />
        {scene.curtain && <StripMesh strip={scene.curtain} transparent />}
        {scene.kerbs.map((k, i) => (
          <StripMesh key={i} strip={k} />
        ))}
        <StripMesh strip={scene.ribbon} />
        <StripMesh strip={scene.start} />
        <Controls
          view={view}
          centreY={scene.centreY}
          autoRotate={autoRotate}
          resetKey={resetKey}
        />
        {showLabels && <LabelTracker anchors={scene.anchors} labels={labels} />}
      </Canvas>
      {showLabels && (
        <div
          className="pointer-events-none absolute inset-0 overflow-hidden"
          aria-hidden="true"
        >
          {layout.corners.map((c, i) => (
            <span
              key={c.number}
              ref={(el) => {
                labels.current[i] = el;
              }}
              className="absolute top-0 left-0 flex h-[1.15rem] min-w-[1.15rem] items-center justify-center rounded-full bg-raised/90 px-1 text-[0.7rem] leading-none font-bold text-foreground tabular-nums ring-1 ring-control/60"
              style={{ visibility: "hidden" }}
            >
              {c.number}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

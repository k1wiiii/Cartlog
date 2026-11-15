"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui";
import { isConvex, quadArea, type Point, type Quad } from "./geometry";

// Shows the photo with the receipt's outline and four corner handles to drag
// (works with touch). Coordinates are in the full photo's pixels.
export function CornerEditor({
  previewUrl,
  width,
  height,
  initial,
  detected,
  onConfirm,
  onRetake,
}: {
  previewUrl: string;
  width: number;
  height: number;
  initial: Quad;
  detected: boolean; // whether the edges were found automatically
  onConfirm: (quad: Quad) => void;
  onRetake: () => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [quad, setQuad] = useState<Quad>(initial);
  const [dragging, setDragging] = useState<number | null>(null);

  const valid = isConvex(quad) && quadArea(quad) > width * height * 0.02;
  // Handle size in photo pixels, so they're ~44px on screen whatever the zoom.
  const [handle, setHandle] = useState(Math.max(width, height) / 25);

  function toPhoto(event: React.PointerEvent): Point {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * width;
    const y = ((event.clientY - rect.top) / rect.height) * height;
    return { x: Math.min(width, Math.max(0, x)), y: Math.min(height, Math.max(0, y)) };
  }

  function onPointerDown(i: number, event: React.PointerEvent<SVGCircleElement>) {
    event.preventDefault();
    (event.target as Element).setPointerCapture(event.pointerId);
    const rect = svgRef.current!.getBoundingClientRect();
    setHandle((22 / rect.width) * width);
    setDragging(i);
  }

  function onPointerMove(event: React.PointerEvent) {
    if (dragging === null) return;
    const p = toPhoto(event);
    setQuad((q) => q.map((c, i) => (i === dragging ? p : c)) as Quad);
  }

  const points = quad.map((p) => `${p.x},${p.y}`).join(" ");
  const names = ["top-left", "top-right", "bottom-right", "bottom-left"];

  return (
    <div className="space-y-4">
      <p className="text-base text-stone-700">
        {detected
          ? "We found the receipt's edges. Drag the corners if they're not quite right."
          : "Drag the four corners to the edges of the receipt."}
      </p>
      <div className="relative mx-auto w-full max-w-md select-none overflow-hidden rounded-xl bg-stone-900">
        {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
        <img src={previewUrl} alt="Your receipt photo" className="block w-full" draggable={false} />
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          className="absolute inset-0 h-full w-full touch-none"
          onPointerMove={onPointerMove}
          onPointerUp={() => setDragging(null)}
          onPointerCancel={() => setDragging(null)}
        >
          {/* Dim everything outside the receipt. */}
          <path
            d={`M0 0H${width}V${height}H0Z M${points.replaceAll(" ", " L")}Z`}
            fillRule="evenodd"
            fill="rgba(0,0,0,0.5)"
          />
          <polygon
            points={points}
            fill="none"
            stroke={valid ? "#10b981" : "#ef4444"}
            strokeWidth={handle / 6}
            strokeLinejoin="round"
          />
          {quad.map((p, i) => (
            <g key={i}>
              <circle cx={p.x} cy={p.y} r={handle / 2} fill="white" stroke="#047857" strokeWidth={handle / 8} />
              {/* Larger invisible circle: an easy target for a thumb. */}
              <circle
                cx={p.x}
                cy={p.y}
                r={handle * 1.2}
                fill="transparent"
                className="cursor-grab"
                role="slider"
                aria-label={`Move ${names[i]} corner`}
                aria-valuetext={`${Math.round(p.x)}, ${Math.round(p.y)}`}
                onPointerDown={(e) => onPointerDown(i, e)}
              />
            </g>
          ))}
        </svg>
      </div>
      {!valid && <p className="text-base font-medium text-red-700">The corners cross over. Drag them back to the receipt&apos;s edges.</p>}
      <div className="flex flex-col gap-2">
        <Button type="button" className="min-h-14 w-full text-lg" disabled={!valid} onClick={() => onConfirm(quad)}>
          ✓ Use this and read receipt
        </Button>
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              setQuad([
                { x: 0, y: 0 },
                { x: width, y: 0 },
                { x: width, y: height },
                { x: 0, y: height },
              ])
            }
          >
            Use whole photo
          </Button>
          <Button type="button" variant="secondary" onClick={onRetake}>
            Retake
          </Button>
        </div>
      </div>
    </div>
  );
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { applyHomography, isConvex, orderCorners, rectToQuad, type Quad } from "./geometry";
import { cleanUp, findReceiptCorners, flatten, fullFrame, type Gray } from "./process";

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

// Is point (x, y) inside the convex quad?
function inside(q: Quad, x: number, y: number) {
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    if ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) < 0) return false;
  }
  return true;
}

// A synthetic photo: a bright, slightly tilted receipt with dark "text"
// lines, on a dark table.
const RECEIPT: Quad = [
  { x: 220, y: 90 },
  { x: 520, y: 110 },
  { x: 500, y: 900 },
  { x: 190, y: 880 },
];
function photo(): Gray {
  const width = 720;
  const height = 1000;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let v = 60 + ((x * 7 + y * 13) % 20); // textured dark table
      if (inside(RECEIPT, x, y)) v = y % 40 < 6 && x % 50 < 35 ? 40 : 235; // paper with text lines
      data[y * width + x] = v;
    }
  }
  return { data, width, height };
}

test("orders corners whatever order they come in", () => {
  const q = orderCorners([RECEIPT[2], RECEIPT[0], RECEIPT[3], RECEIPT[1]]);
  assert.deepEqual(q, RECEIPT);
  assert.equal(isConvex(q), true);
  assert.equal(isConvex([RECEIPT[0], RECEIPT[2], RECEIPT[1], RECEIPT[3]]), false); // bow tie
});

test("the perspective transform maps the rectangle's corners onto the quad", () => {
  const H = rectToQuad(300, 800, RECEIPT);
  const corners = [[0, 0], [300, 0], [300, 800], [0, 800]].map(([u, v]) => applyHomography(H, u, v));
  corners.forEach((p, i) => {
    assert.ok(near(p.x, RECEIPT[i].x, 1e-6) && near(p.y, RECEIPT[i].y, 1e-6), `corner ${i}`);
  });
});

test("finds a receipt on a darker table", () => {
  const found = findReceiptCorners(photo());
  assert.ok(found, "should find the receipt");
  found.forEach((p, i) => {
    assert.ok(near(p.x, RECEIPT[i].x, 12) && near(p.y, RECEIPT[i].y, 12), `corner ${i}: ${JSON.stringify(p)}`);
  });
});

test("gives up (so the person adjusts) when there's no contrast", () => {
  const blank: Gray = { data: new Uint8Array(400 * 600).fill(230), width: 400, height: 600 };
  assert.equal(findReceiptCorners(blank), null);
});

test("flattening crops to just the receipt, upright", () => {
  const img = photo();
  const flat = flatten(img, findReceiptCorners(img)!);
  assert.ok(near(flat.width, 310, 25) && near(flat.height, 800, 30), `${flat.width}x${flat.height}`);
  // No dark table left at the edges: the border is paper (or text).
  let dark = 0;
  for (let y = 5; y < flat.height - 5; y++) if (flat.data[y * flat.width + 3] < 100 && flat.data[y * flat.width + 3] > 50) dark++;
  assert.ok(dark < flat.height * 0.1, `table pixels at the edge: ${dark}`);
});

test("flattening keeps big photos within the size limit", () => {
  const img: Gray = { data: new Uint8Array(100 * 100), width: 100, height: 100 };
  const flat = flatten(img, fullFrame(100, 100), 50);
  assert.deepEqual([flat.width, flat.height], [50, 50]);
});

test("clean-up removes a shadow but keeps the text dark", () => {
  // Paper that fades from bright (left) to shadowed (right), with text.
  const width = 400;
  const height = 300;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const paper = 230 - (x / width) * 130; // 230 → 100
      data[y * width + x] = y % 30 < 4 ? paper * 0.3 : paper;
    }
  }
  const out = cleanUp({ data, width, height });
  const at = (x: number, y: number) => out.data[y * width + x];
  assert.ok(at(20, 15) > 230 && at(380, 15) > 230, `paper left ${at(20, 15)}, right ${at(380, 15)}`);
  assert.ok(at(20, 1) < 100 && at(380, 1) < 100, `text left ${at(20, 1)}, right ${at(380, 1)}`);
});

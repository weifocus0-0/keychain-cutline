/* Keychain Cutline - core geometry / mask processing.
   Pure functions, no DOM. Works in browser (window.KeychainCore) and Node (module.exports).
   No third-party code. */
(function (global) {
  'use strict';

  /* ---------- mask extraction ---------- */

  // data: Uint8ClampedArray RGBA. Returns {mask:Uint8Array, mode:'alpha'|'background', islands:int}
  function maskFromRGBA(data, w, h, opts) {
    opts = opts || {};
    var tol = opts.tolerance != null ? opts.tolerance : 28; // background colour tolerance
    var n = w * h, i, p;
    var transparent = 0;
    for (i = 0; i < n; i++) if (data[i * 4 + 3] < 200) transparent++;

    var mask = new Uint8Array(n);
    var mode;
    if (transparent > n * 0.02) {
      mode = 'alpha';
      for (i = 0; i < n; i++) mask[i] = data[i * 4 + 3] > 128 ? 1 : 0;
    } else {
      mode = 'background';
      var bgMask = adaptiveBackground(data, w, h, tol, opts.pickedColors || []);
      for (i = 0; i < n; i++) mask[i] = bgMask[i] ? 0 : 1;
    }
    var cleaned = keepLargestComponent(mask, w, h);
    mask = fillHoles(cleaned.mask, w, h);
    return { mask: mask, mode: mode, islands: cleaned.removed };
  }


  function colourDist2(data, i, rgb) {
    var p = i * 4;
    var dr = data[p] - rgb[0], dg = data[p + 1] - rgb[1], db = data[p + 2] - rgb[2];
    return dr * dr + dg * dg + db * db;
  }

  // Background = reachable from the border through low colour-gradient steps
  // (handles gradient / vignette / soft shadow backgrounds, not just flat white),
  // plus anything close to a user-picked background colour.
  // Cost of a path = largest single-step colour jump along it (bucket Dijkstra).
  function adaptiveBackground(data, w, h, tol, pickedColors) {
    var n = w * h;
    var maxCost = tol * tol;              // squared colour distance budget per step
    var cost = new Float32Array(n).fill(Infinity);
    var buckets = [];
    function push(i, c) {
      if (c >= cost[i]) return;
      cost[i] = c;
      var b = Math.min(255, Math.floor(Math.sqrt(c)));
      (buckets[b] || (buckets[b] = [])).push(i);
    }
    var x, y, i;
    for (x = 0; x < w; x++) { push(x, 0); push((h - 1) * w + x, 0); }
    for (y = 0; y < h; y++) { push(y * w, 0); push(y * w + w - 1, 0); }
    // picked colours seed everywhere they appear (magic-wand style)
    pickedColors.forEach(function (rgb) {
      var lim = tol * tol * 3;
      for (i = 0; i < n; i++) if (colourDist2(data, i, rgb) <= lim) push(i, 0);
    });
    for (var b = 0; b < buckets.length; b++) {
      var bucket = buckets[b];
      if (!bucket) continue;
      while (bucket.length) {
        i = bucket.pop();
        if (Math.floor(Math.sqrt(cost[i])) !== b && cost[i] > 0) continue;
        var cx = i % w, cy = (i / w) | 0, p = i * 4;
        var nb = [cx > 0 ? i - 1 : -1, cx < w - 1 ? i + 1 : -1,
                  cy > 0 ? i - w : -1, cy < h - 1 ? i + w : -1];
        for (var k = 0; k < 4; k++) {
          var j = nb[k]; if (j < 0) continue;
          var q = j * 4;
          var dr = data[p] - data[q], dg = data[p + 1] - data[q + 1], db = data[p + 2] - data[q + 2];
          var step = dr * dr + dg * dg + db * db;
          var c = Math.max(cost[i], step);
          if (c <= maxCost) push(j, c);
        }
      }
    }
    var out = new Uint8Array(n);
    for (i = 0; i < n; i++) out[i] = cost[i] <= maxCost ? 1 : 0;
    return out;
  }

  // Shrink mask by r pixels (removes white fringe left by background removal).
  function erodeMask(mask, w, h, r) {
    if (!r || r <= 0) return mask;
    var inv = new Uint8Array(w * h);
    for (var i = 0; i < w * h; i++) inv[i] = mask[i] ? 0 : 1;
    var d = distanceToSubject(inv, w, h); // distance to background
    var out = new Uint8Array(w * h);
    for (var j = 0; j < w * h; j++) out[j] = (mask[j] && d[j] > r) ? 1 : 0;
    return keepLargestComponent(out, w, h).mask;
  }

  function sampleCorners(data, w, h) {
    var pts = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1],
               [w >> 1, 0], [w >> 1, h - 1], [0, h >> 1], [w - 1, h >> 1]];
    var r = 0, g = 0, b = 0;
    pts.forEach(function (pt) {
      var p = (pt[1] * w + pt[0]) * 4;
      r += data[p]; g += data[p + 1]; b += data[p + 2];
    });
    return [r / pts.length, g / pts.length, b / pts.length];
  }

  function floodFromBorders(cand, w, h) {
    var out = new Uint8Array(w * h);
    var stack = [];
    function seed(x, y) {
      var i = y * w + x;
      if (cand[i] && !out[i]) { out[i] = 1; stack.push(i); }
    }
    for (var x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
    for (var y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }
    while (stack.length) {
      var i = stack.pop(), cx = i % w, cy = (i / w) | 0;
      if (cx > 0) seed(cx - 1, cy);
      if (cx < w - 1) seed(cx + 1, cy);
      if (cy > 0) seed(cx, cy - 1);
      if (cy < h - 1) seed(cx, cy + 1);
    }
    return out;
  }

  function keepLargestComponent(mask, w, h) {
    var n = w * h, label = new Int32Array(n).fill(-1), sizes = [];
    for (var s = 0; s < n; s++) {
      if (!mask[s] || label[s] >= 0) continue;
      var id = sizes.length, size = 0, stack = [s];
      label[s] = id;
      while (stack.length) {
        var i = stack.pop(); size++;
        var cx = i % w, cy = (i / w) | 0;
        var nb = [cx > 0 ? i - 1 : -1, cx < w - 1 ? i + 1 : -1,
                  cy > 0 ? i - w : -1, cy < h - 1 ? i + w : -1];
        for (var k = 0; k < 4; k++) {
          var j = nb[k];
          if (j >= 0 && mask[j] && label[j] < 0) { label[j] = id; stack.push(j); }
        }
      }
      sizes.push(size);
    }
    if (!sizes.length) return { mask: mask, removed: 0 };
    var best = 0;
    for (var t = 1; t < sizes.length; t++) if (sizes[t] > sizes[best]) best = t;
    var out = new Uint8Array(n), removed = 0;
    for (var i2 = 0; i2 < n; i2++) out[i2] = label[i2] === best ? 1 : 0;
    sizes.forEach(function (sz, idx) { if (idx !== best && sz > 20) removed++; });
    return { mask: out, removed: removed };
  }

  function fillHoles(mask, w, h) {
    var inv = new Uint8Array(w * h);
    for (var i = 0; i < w * h; i++) inv[i] = mask[i] ? 0 : 1;
    var outside = floodFromBorders(inv, w, h);
    var out = new Uint8Array(mask);
    for (var j = 0; j < w * h; j++) if (!mask[j] && !outside[j]) out[j] = 1;
    return out;
  }

  /* ---------- mask smoothing & dilation (the "巡边 offset") ---------- */

  // Separable box blur on a 0/1 mask, threshold at 0.5. Rounds corners, removes spikes.
  function smoothMask(mask, w, h, radius) {
    if (!radius || radius < 0.5) return mask;
    var r = Math.round(radius);
    var tmp = new Float32Array(w * h), out = new Uint8Array(w * h);
    var x, y, i, sum, cnt;
    for (y = 0; y < h; y++) {
      sum = 0; cnt = 0;
      for (x = -r; x <= r; x++) { if (x >= 0 && x < w) { sum += mask[y * w + x]; cnt++; } }
      for (x = 0; x < w; x++) {
        tmp[y * w + x] = sum / cnt;
        var xa = x - r, xb = x + r + 1;
        if (xa >= 0) { sum -= mask[y * w + xa]; cnt--; }
        if (xb < w) { sum += mask[y * w + xb]; cnt++; }
      }
    }
    for (x = 0; x < w; x++) {
      sum = 0; cnt = 0;
      for (y = -r; y <= r; y++) { if (y >= 0 && y < h) { sum += tmp[y * w + x]; cnt++; } }
      for (y = 0; y < h; y++) {
        out[y * w + x] = (sum / cnt) >= 0.5 ? 1 : 0;
        var ya = y - r, yb = y + r + 1;
        if (ya >= 0) { sum -= tmp[ya * w + x]; cnt--; }
        if (yb < h) { sum += tmp[yb * w + x]; cnt++; }
      }
    }
    return fillHoles(keepLargestComponent(out, w, h).mask, w, h);
  }

  // Chamfer distance transform: distance from every pixel to nearest subject pixel.
  function distanceToSubject(mask, w, h) {
    var INF = 1e9, d = new Float32Array(w * h), x, y, i;
    for (i = 0; i < w * h; i++) d[i] = mask[i] ? 0 : INF;
    var D1 = 1, D2 = Math.SQRT2;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x; if (!d[i]) continue;
      if (x > 0) d[i] = Math.min(d[i], d[i - 1] + D1);
      if (y > 0) d[i] = Math.min(d[i], d[i - w] + D1);
      if (x > 0 && y > 0) d[i] = Math.min(d[i], d[i - w - 1] + D2);
      if (x < w - 1 && y > 0) d[i] = Math.min(d[i], d[i - w + 1] + D2);
    }
    for (y = h - 1; y >= 0; y--) for (x = w - 1; x >= 0; x--) {
      i = y * w + x; if (!d[i]) continue;
      if (x < w - 1) d[i] = Math.min(d[i], d[i + 1] + D1);
      if (y < h - 1) d[i] = Math.min(d[i], d[i + w] + D1);
      if (x < w - 1 && y < h - 1) d[i] = Math.min(d[i], d[i + w + 1] + D2);
      if (x > 0 && y < h - 1) d[i] = Math.min(d[i], d[i + w - 1] + D2);
    }
    return d;
  }

  function dilate(mask, w, h, radiusPx) {
    if (!radiusPx || radiusPx <= 0) return mask;
    var d = distanceToSubject(mask, w, h), out = new Uint8Array(w * h);
    for (var i = 0; i < w * h; i++) out[i] = d[i] <= radiusPx ? 1 : 0;
    return fillHoles(out, w, h);
  }

  /* ---------- contour tracing ---------- */

  // Directed boundary edges of subject pixels, stitched into loops. Largest loop wins.
  function traceContour(mask, w, h) {
    var edges = new Map(); // "x,y" -> array of [x,y] end points
    function add(x1, y1, x2, y2) {
      var k = x1 + ',' + y1;
      if (!edges.has(k)) edges.set(k, []);
      edges.get(k).push([x2, y2]);
    }
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (y === 0 || !mask[(y - 1) * w + x]) add(x, y, x + 1, y);            // top
      if (x === w - 1 || !mask[y * w + x + 1]) add(x + 1, y, x + 1, y + 1);  // right
      if (y === h - 1 || !mask[(y + 1) * w + x]) add(x + 1, y + 1, x, y + 1);// bottom
      if (x === 0 || !mask[y * w + x - 1]) add(x, y + 1, x, y);              // left
    }
    var best = null, bestArea = -1;
    edges.forEach(function (ends, startKey) {
      while (ends.length) {
        var start = startKey.split(',').map(Number);
        var loop = [start], cur = start, guard = 0;
        while (guard++ < 2000000) {
          var list = edges.get(cur[0] + ',' + cur[1]);
          if (!list || !list.length) break;
          var nxt = list.pop();
          if (nxt[0] === start[0] && nxt[1] === start[1]) break;
          loop.push(nxt); cur = nxt;
        }
        if (loop.length > 2) {
          var a = Math.abs(polygonArea(loop));
          if (a > bestArea) { bestArea = a; best = loop; }
        }
      }
    });
    return best || [];
  }

  function polygonArea(pts) {
    var a = 0;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], q = pts[(i + 1) % pts.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a / 2;
  }

  function bbox(pts) {
    var minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    pts.forEach(function (p) {
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
    });
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY,
             width: maxX - minX, height: maxY - minY };
  }

  // Douglas-Peucker for a closed polygon.
  function simplifyClosed(pts, epsilon) {
    if (pts.length < 4) return pts;
    // anchor at two far-apart points, simplify both chains
    var a = 0, b = 0, best = -1;
    for (var i = 0; i < pts.length; i++) {
      var dx = pts[i][0] - pts[0][0], dy = pts[i][1] - pts[0][1], d = dx * dx + dy * dy;
      if (d > best) { best = d; b = i; }
    }
    var chain1 = pts.slice(a, b + 1);
    var chain2 = pts.slice(b).concat([pts[0]]);
    var s1 = simplifyOpen(chain1, epsilon), s2 = simplifyOpen(chain2, epsilon);
    return s1.concat(s2.slice(1, -1));
  }

  function simplifyOpen(pts, epsilon) {
    if (pts.length < 3) return pts.slice();
    var keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    var stack = [[0, pts.length - 1]];
    while (stack.length) {
      var seg = stack.pop(), lo = seg[0], hi = seg[1];
      var p1 = pts[lo], p2 = pts[hi], maxD = 0, idx = -1;
      for (var i = lo + 1; i < hi; i++) {
        var d = pointSegDist(pts[i], p1, p2);
        if (d > maxD) { maxD = d; idx = i; }
      }
      if (maxD > epsilon && idx > 0) {
        keep[idx] = 1;
        stack.push([lo, idx], [idx, hi]);
      }
    }
    return pts.filter(function (_, i) { return keep[i]; });
  }

  function pointSegDist(p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1];
    var len2 = dx * dx + dy * dy;
    var t = len2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    var ex = a[0] + t * dx - p[0], ey = a[1] + t * dy - p[1];
    return Math.sqrt(ex * ex + ey * ey);
  }

  function distToPolygon(p, pts) {
    var best = 1e9;
    for (var i = 0; i < pts.length; i++) {
      var d = pointSegDist(p, pts[i], pts[(i + 1) % pts.length]);
      if (d < best) best = d;
    }
    return best;
  }

  function pointInPolygon(p, pts) {
    var inside = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      var xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if (((yi > p[1]) !== (yj > p[1])) &&
          (p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  
  /* ---------- sub-pixel contour (signed distance + marching squares) ---------- */

  function signedDistance(mask, w, h) {
    var inv = new Uint8Array(w * h), i;
    for (i = 0; i < w * h; i++) inv[i] = mask[i] ? 0 : 1;
    var dOut = distanceToSubject(mask, w, h); // bg pixel -> nearest subject
    var dIn = distanceToSubject(inv, w, h);   // subject pixel -> nearest bg
    var sd = new Float32Array(w * h);
    for (i = 0; i < w * h; i++) sd[i] = mask[i] ? -(dIn[i] - 0.5) : (dOut[i] - 0.5);
    return sd;
  }

  function blurFloat(src, w, h, radius, passes) {
    var r = Math.round(radius);
    if (r < 1) return src;
    var cur = src;
    for (var pass = 0; pass < passes; pass++) {
      var tmp = new Float32Array(w * h), out = new Float32Array(w * h);
      var x, y, sum, cnt;
      for (y = 0; y < h; y++) {
        sum = 0; cnt = 0;
        for (x = -r; x <= r; x++) if (x >= 0 && x < w) { sum += cur[y * w + x]; cnt++; }
        for (x = 0; x < w; x++) {
          tmp[y * w + x] = sum / cnt;
          if (x - r >= 0) { sum -= cur[y * w + x - r]; cnt--; }
          if (x + r + 1 < w) { sum += cur[y * w + x + r + 1]; cnt++; }
        }
      }
      for (x = 0; x < w; x++) {
        sum = 0; cnt = 0;
        for (y = -r; y <= r; y++) if (y >= 0 && y < h) { sum += tmp[y * w + x]; cnt++; }
        for (y = 0; y < h; y++) {
          out[y * w + x] = sum / cnt;
          if (y - r >= 0) { sum -= tmp[(y - r) * w + x]; cnt--; }
          if (y + r + 1 < h) { sum += tmp[(y + r + 1) * w + x]; cnt++; }
        }
      }
      cur = out;
    }
    return cur;
  }

  // Iso-contour of a float field at `level`, nodes at pixel centres.
  // Returns the largest closed loop with sub-pixel coordinates.
  function marchingSquares(field, w, h, level) {
    var segs = [];
    function interp(x1, y1, v1, x2, y2, v2) {
      var t = (level - v1) / (v2 - v1);
      t = Math.max(0, Math.min(1, t));
      return [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
    }
    for (var y = 0; y < h - 1; y++) for (var x = 0; x < w - 1; x++) {
      var vTL = field[y * w + x], vTR = field[y * w + x + 1];
      var vBR = field[(y + 1) * w + x + 1], vBL = field[(y + 1) * w + x];
      var idx = (vTL < level ? 8 : 0) | (vTR < level ? 4 : 0) |
                (vBR < level ? 2 : 0) | (vBL < level ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      var cx = x + 0.5, cy = y + 0.5;
      var top = function () { return interp(cx, cy, vTL, cx + 1, cy, vTR); };
      var right = function () { return interp(cx + 1, cy, vTR, cx + 1, cy + 1, vBR); };
      var bottom = function () { return interp(cx, cy + 1, vBL, cx + 1, cy + 1, vBR); };
      var left = function () { return interp(cx, cy, vTL, cx, cy + 1, vBL); };
      var E = { t: top, r: right, b: bottom, l: left };
      var table = {
        1: [['l', 'b']], 2: [['b', 'r']], 3: [['l', 'r']], 4: [['t', 'r']],
        6: [['t', 'b']], 7: [['l', 't']], 8: [['l', 't']], 9: [['t', 'b']],
        11: [['t', 'r']], 12: [['l', 'r']], 13: [['b', 'r']], 14: [['l', 'b']]
      };
      var pairs = table[idx];
      if (idx === 5 || idx === 10) { // saddle: decide by centre value
        var centreInside = (vTL + vTR + vBR + vBL) / 4 < level;
        if ((idx === 5) === centreInside) pairs = [['l', 't'], ['b', 'r']];
        else pairs = [['l', 'b'], ['t', 'r']];
      }
      pairs.forEach(function (pr) { segs.push([E[pr[0]](), E[pr[1]]()]); });
    }
    // stitch segments into loops
    function key(p) { return Math.round(p[0] * 10000) + ',' + Math.round(p[1] * 10000); }
    var adj = new Map();
    segs.forEach(function (sg, i) {
      [0, 1].forEach(function (end) {
        var k = key(sg[end]);
        if (!adj.has(k)) adj.set(k, []);
        adj.get(k).push({ seg: i, end: end });
      });
    });
    var used = new Uint8Array(segs.length), best = null, bestArea = -1;
    for (var s0 = 0; s0 < segs.length; s0++) {
      if (used[s0]) continue;
      used[s0] = 1;
      var loop = [segs[s0][0], segs[s0][1]];
      var guard = 0;
      while (guard++ < segs.length + 5) {
        var cur = loop[loop.length - 1];
        var cands = adj.get(key(cur)) || [];
        var next = null;
        for (var ci = 0; ci < cands.length; ci++) {
          if (!used[cands[ci].seg]) { next = cands[ci]; break; }
        }
        if (!next) break;
        used[next.seg] = 1;
        loop.push(segs[next.seg][1 - next.end]);
        if (key(loop[loop.length - 1]) === key(loop[0])) { loop.pop(); break; }
      }
      if (loop.length > 2) {
        var a = Math.abs(polygonArea(loop));
        if (a > bestArea) { bestArea = a; best = loop; }
      }
    }
    return best || [];
  }

  // Gentle Laplacian smoothing of polygon points (keeps overall size).
  function smoothPoints(pts, iterations, lambda) {
    var cur = pts;
    for (var it = 0; it < iterations; it++) {
      var n = cur.length, out = new Array(n);
      for (var i = 0; i < n; i++) {
        var p = cur[i], a = cur[(i - 1 + n) % n], b = cur[(i + 1) % n];
        out[i] = [p[0] + lambda * ((a[0] + b[0]) / 2 - p[0]),
                  p[1] + lambda * ((a[1] + b[1]) / 2 - p[1])];
      }
      cur = out;
    }
    return cur;
  }

/* ---------- main entry ---------- */

  // mask -> cut-line polygon (pixel coordinates of the working image).
  // Sub-pixel iso-contour of the (blurred) signed-distance field at the offset
  // level: far smoother than tracing pixel staircases, and the offset is exact.
  function buildCutline(mask, w, h, opts) {
    opts = opts || {};
    var smooth = opts.smoothPx || 0;
    var field = signedDistance(fillHoles(mask, w, h), w, h);
    if (smooth > 0) field = blurFloat(field, w, h, Math.max(1, smooth * 0.45), 2);
    var level = (opts.offsetPx || 0) + Math.min(1.2, smooth * 0.25); // compensate blur shrinkage
    var raw = marchingSquares(field, w, h, level);
    if (raw.length < 3) { // fallback: pixel tracing
      var m = dilate(smoothMask(mask, w, h, smooth), w, h, opts.offsetPx || 0);
      raw = traceContour(m, w, h);
    }
    var pts = simplifyClosed(raw, opts.epsilon != null ? opts.epsilon : 0.7);
    if (smooth > 0 && pts.length > 8) pts = smoothPoints(pts, 2, 0.2);
    return { points: pts, rawCount: raw.length, bbox: bbox(pts) };
  }

  // Smooth closed SVG path through points (Catmull-Rom -> cubic Bezier).
  function pointsToSmoothPath(pts, scale, ox, oy) {
    scale = scale || 1; ox = ox || 0; oy = oy || 0;
    var P = pts.map(function (p) { return [p[0] * scale + ox, p[1] * scale + oy]; });
    var n = P.length;
    if (n < 3) return '';
    function f(v) { return Math.round(v * 1000) / 1000; }
    var d = 'M' + f(P[0][0]) + ' ' + f(P[0][1]);
    for (var i = 0; i < n; i++) {
      var p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
      var c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
      var c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += 'C' + f(c1x) + ' ' + f(c1y) + ' ' + f(c2x) + ' ' + f(c2y) + ' ' + f(p2[0]) + ' ' + f(p2[1]);
    }
    return d + 'Z';
  }

  var api = {
    maskFromRGBA: maskFromRGBA,
    erodeMask: erodeMask,
    fillHoles: fillHoles,
    adaptiveBackground: adaptiveBackground,
    smoothMask: smoothMask,
    dilate: dilate,
    traceContour: traceContour,
    buildCutline: buildCutline,
    simplifyClosed: simplifyClosed,
    polygonArea: polygonArea,
    bbox: bbox,
    distToPolygon: distToPolygon,
    pointInPolygon: pointInPolygon,
    pointsToSmoothPath: pointsToSmoothPath
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.KeychainCore = api;
})(typeof window !== 'undefined' ? window : globalThis);

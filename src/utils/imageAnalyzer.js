/**
 * 户型图图片分析工具（纯 Canvas API，无外部依赖）
 * 使用自适应二值化 → Zhang-Suen 骨架化 → 线段提取
 * 骨架化确保厚墙变为单像素中心线，避免双线问题
 */

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片加载失败')); };
    img.src = url;
  });
}

function imageToCanvas(img, maxDim = 1000) {
  let w = img.naturalWidth || img.width;
  let h = img.naturalHeight || img.height;
  if (Math.max(w, h) > maxDim) {
    const r = maxDim / Math.max(w, h);
    w = Math.round(w * r);
    h = Math.round(h * r);
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  return { canvas: c, ctx, width: w, height: h };
}

function toGrayscale(ctx, w, h) {
  const { data } = ctx.getImageData(0, 0, w, h);
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) {
    const o = i * 4;
    gray[i] = (data[o] * 77 + data[o + 1] * 150 + data[o + 2] * 29) >> 8;
  }
  return gray;
}

function gaussBlur(gray, w, h) {
  const out = new Uint8Array(w * h);
  const k = [1, 4, 6, 4, 1, 4, 16, 24, 16, 4, 6, 24, 36, 24, 6, 4, 16, 24, 16, 4, 1, 4, 6, 4, 1];
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      let s = 0, ki = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          s += gray[(y + dy) * w + (x + dx)] * k[ki++];
      out[y * w + x] = (s / 256) | 0;
    }
  }
  return out;
}

/**
 * 自适应阈值二值化（检测深色墙壁）
 * 返回: 1=墙壁前景, 0=背景
 */
function adaptiveBinarize(gray, w, h) {
  const bin = new Uint8Array(w * h);
  const blockR = 12;
  const C = 10;
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let rs = 0;
    for (let x = 0; x < w; x++) {
      rs += gray[y * w + x];
      integral[(y + 1) * (w + 1) + (x + 1)] = integral[y * (w + 1) + (x + 1)] + rs;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x1 = Math.max(0, x - blockR), y1 = Math.max(0, y - blockR);
      const x2 = Math.min(w - 1, x + blockR), y2 = Math.min(h - 1, y + blockR);
      const cnt = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum = integral[(y2 + 1) * (w + 1) + (x2 + 1)]
        - integral[y1 * (w + 1) + (x2 + 1)]
        - integral[(y2 + 1) * (w + 1) + x1]
        + integral[y1 * (w + 1) + x1];
      bin[y * w + x] = gray[y * w + x] < (sum / cnt) - C ? 1 : 0;
    }
  }
  return bin;
}

function dilate(bin, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++)
      out[y * w + x] = (bin[y * w + x] || bin[(y - 1) * w + x] || bin[(y + 1) * w + x] ||
        bin[y * w + x - 1] || bin[y * w + x + 1]) ? 1 : 0;
  return out;
}

function erode(bin, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++)
      out[y * w + x] = (bin[y * w + x] && bin[(y - 1) * w + x] && bin[(y + 1) * w + x] &&
        bin[y * w + x - 1] && bin[y * w + x + 1]) ? 1 : 0;
  return out;
}

/**
 * Zhang-Suen 骨架化（薄化）
 * 将多像素宽的墙壁缩减为单像素宽中心线
 */
function zhangSuenThin(bin, w, h) {
  const img = new Uint8Array(bin);
  let changed = true;
  const p = (y, x) => (x >= 0 && x < w && y >= 0 && y < h) ? img[y * w + x] : 0;

  while (changed) {
    changed = false;
    const toRemove = [];

    // Sub-iteration 1
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        if (!img[y * w + x]) continue;
        const p2 = p(y - 1, x), p3 = p(y - 1, x + 1), p4 = p(y, x + 1);
        const p5 = p(y + 1, x + 1), p6 = p(y + 1, x), p7 = p(y + 1, x - 1);
        const p8 = p(y, x - 1), p9 = p(y - 1, x - 1);
        const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (B < 2 || B > 6) continue;
        const seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
        let A = 0;
        for (let i = 0; i < 8; i++) if (seq[i] === 0 && seq[i + 1] === 1) A++;
        if (A !== 1) continue;
        if (p2 * p4 * p6 !== 0) continue;
        if (p4 * p6 * p8 !== 0) continue;
        toRemove.push(y * w + x);
      }
    }
    for (const idx of toRemove) { img[idx] = 0; changed = true; }
    toRemove.length = 0;

    // Sub-iteration 2
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        if (!img[y * w + x]) continue;
        const p2 = p(y - 1, x), p3 = p(y - 1, x + 1), p4 = p(y, x + 1);
        const p5 = p(y + 1, x + 1), p6 = p(y + 1, x), p7 = p(y + 1, x - 1);
        const p8 = p(y, x - 1), p9 = p(y - 1, x - 1);
        const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (B < 2 || B > 6) continue;
        const seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
        let A = 0;
        for (let i = 0; i < 8; i++) if (seq[i] === 0 && seq[i + 1] === 1) A++;
        if (A !== 1) continue;
        if (p2 * p4 * p8 !== 0) continue;
        if (p2 * p6 * p8 !== 0) continue;
        toRemove.push(y * w + x);
      }
    }
    for (const idx of toRemove) { img[idx] = 0; changed = true; }
  }
  return img;
}

/**
 * 从骨架图中提取线段（连通域 → 最远两点 → 直线性检验）
 */
function extractLinesFromSkeleton(skel, w, h, minLen) {
  const visited = new Uint8Array(w * h);
  const lines = [];
  const dirs8 = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!skel[y * w + x] || visited[y * w + x]) continue;

      const chain = [];
      const stack = [[x, y]];
      while (stack.length) {
        const [cx, cy] = stack.pop();
        const ci = cy * w + cx;
        if (visited[ci]) continue;
        visited[ci] = 1;
        chain.push([cx, cy]);
        for (const [dy, dx] of dirs8) {
          const nx = cx + dx, ny = cy + dy;
          if (nx >= 0 && nx < w && ny >= 0 && ny < h && skel[ny * w + nx] && !visited[ny * w + nx])
            stack.push([nx, ny]);
        }
      }

      if (chain.length < minLen) continue;

      // 分割长链为近似直线段：用递归 Douglas-Peucker 简化
      const simplified = douglasPeucker(chain, Math.max(3, minLen * 0.08));
      for (let i = 0; i < simplified.length - 1; i++) {
        const [x1, y1] = simplified[i];
        const [x2, y2] = simplified[i + 1];
        const d = Math.hypot(x2 - x1, y2 - y1);
        if (d >= minLen) {
          lines.push({ x1, y1, x2, y2 });
        }
      }
    }
  }
  return lines;
}

function douglasPeucker(points, epsilon) {
  if (points.length <= 2) return points;
  let maxD = 0, maxI = 0;
  const [sx, sy] = points[0];
  const [ex, ey] = points[points.length - 1];
  const dx = ex - sx, dy = ey - sy;
  const lenSq = dx * dx + dy * dy;

  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i];
    let d;
    if (lenSq < 1e-6) {
      d = Math.hypot(px - sx, py - sy);
    } else {
      const t = Math.max(0, Math.min(1, ((px - sx) * dx + (py - sy) * dy) / lenSq));
      d = Math.hypot(px - (sx + t * dx), py - (sy + t * dy));
    }
    if (d > maxD) { maxD = d; maxI = i; }
  }

  if (maxD <= epsilon) return [points[0], points[points.length - 1]];

  const left = douglasPeucker(points.slice(0, maxI + 1), epsilon);
  const right = douglasPeucker(points.slice(maxI), epsilon);
  return left.slice(0, -1).concat(right);
}

/**
 * 合并近距离平行线段为单条中心线
 */
function mergeParallelLines(lines, distThresh, angleDeg) {
  if (!lines.length) return [];
  const aRad = angleDeg * Math.PI / 180;
  const arr = lines.map(l => ({ ...l, alive: true }));

  for (let i = 0; i < arr.length; i++) {
    if (!arr[i].alive) continue;
    for (let j = i + 1; j < arr.length; j++) {
      if (!arr[j].alive) continue;
      const a = arr[i], b = arr[j];
      const angA = Math.atan2(a.y2 - a.y1, a.x2 - a.x1);
      const angB = Math.atan2(b.y2 - b.y1, b.x2 - b.x1);
      let da = Math.abs(angA - angB);
      if (da > Math.PI) da = 2 * Math.PI - da;
      if (da > Math.PI / 2) da = Math.PI - da;
      if (da > aRad) continue;

      const midA = [(a.x1 + a.x2) / 2, (a.y1 + a.y2) / 2];
      const midB = [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2];
      const midDist = Math.hypot(midA[0] - midB[0], midA[1] - midB[1]);
      const lenA = Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
      const lenB = Math.hypot(b.x2 - b.x1, b.y2 - b.y1);
      if (midDist > Math.max(lenA, lenB) * 0.5 + distThresh) continue;

      // 计算垂直距离
      const ux = Math.cos(angA), uy = Math.sin(angA);
      const perpB1 = Math.abs((b.x1 - a.x1) * (-uy) + (b.y1 - a.y1) * ux);
      const perpB2 = Math.abs((b.x2 - a.x1) * (-uy) + (b.y2 - a.y1) * ux);
      if (Math.max(perpB1, perpB2) > distThresh) continue;

      // 合并: 投影到主方向取最远两端，中心线取平均
      const pts = [[a.x1, a.y1], [a.x2, a.y2], [b.x1, b.y1], [b.x2, b.y2]];
      const projs = pts.map(p => p[0] * ux + p[1] * uy);
      const cx = (midA[0] + midB[0]) / 2, cy = (midA[1] + midB[1]) / 2;
      const halfLen = (Math.max(...projs) - Math.min(...projs)) / 2;
      arr[i] = {
        x1: cx - ux * halfLen, y1: cy - uy * halfLen,
        x2: cx + ux * halfLen, y2: cy + uy * halfLen,
        alive: true
      };
      arr[j].alive = false;
    }
  }
  return arr.filter(l => l.alive).map(({ x1, y1, x2, y2 }) => ({ x1, y1, x2, y2 }));
}

/**
 * 将线段端点吸附到附近端点（连贯墙角）
 */
function snapEndpoints(lines, snapDist) {
  const pts = [];
  lines.forEach((l, i) => {
    pts.push({ x: l.x1, y: l.y1, li: i, end: 0 });
    pts.push({ x: l.x2, y: l.y2, li: i, end: 1 });
  });

  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      if (pts[i].li === pts[j].li) continue;
      const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
      if (d < snapDist) {
        const mx = (pts[i].x + pts[j].x) / 2;
        const my = (pts[i].y + pts[j].y) / 2;
        pts[i].x = mx; pts[i].y = my;
        pts[j].x = mx; pts[j].y = my;
      }
    }
  }

  pts.forEach(p => {
    const l = lines[p.li];
    if (p.end === 0) { l.x1 = p.x; l.y1 = p.y; }
    else { l.x2 = p.x; l.y2 = p.y; }
  });
  return lines;
}

/**
 * 连通域房间检测
 */
function detectRooms(wallBin, w, h, minArea) {
  const label = new Int32Array(w * h);
  let id = 0;
  const rooms = [];

  for (let i = 0; i < wallBin.length; i++) if (wallBin[i]) label[i] = -1;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      if (label[y * w + x] !== 0) continue;
      id++;
      const q = [[x, y]];
      label[y * w + x] = id;
      let count = 0, sx = 0, sy = 0;
      let bx0 = x, bx1 = x, by0 = y, by1 = y;

      while (q.length) {
        const [cx, cy] = q.shift();
        count++; sx += cx; sy += cy;
        if (cx < bx0) bx0 = cx; if (cx > bx1) bx1 = cx;
        if (cy < by0) by0 = cy; if (cy > by1) by1 = cy;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          if (label[ny * w + nx] === 0) {
            label[ny * w + nx] = id;
            q.push([nx, ny]);
          }
        }
      }

      if (count < minArea || count > w * h * 0.5) continue;
      const ratio = Math.min(bx1 - bx0, by1 - by0) / (Math.max(bx1 - bx0, by1 - by0) || 1);
      if (ratio < 0.15) continue;

      rooms.push({
        id: `room_${rooms.length}`,
        polygon: [
          { x: bx0, y: by0 }, { x: bx1, y: by0 },
          { x: bx1, y: by1 }, { x: bx0, y: by1 }
        ],
        center: { x: sx / count, y: sy / count },
        area: count
      });
    }
  }
  return rooms;
}

/**
 * 门窗检测（共线墙段之间的缺口）
 */
function detectOpenings(lines, dim) {
  const doors = [], windows = [];
  const minGap = dim * 0.02, maxGap = dim * 0.12;

  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i], b = lines[j];
      const angA = Math.atan2(a.y2 - a.y1, a.x2 - a.x1);
      const angB = Math.atan2(b.y2 - b.y1, b.x2 - b.x1);
      let da = Math.abs(angA - angB);
      if (da > Math.PI) da = 2 * Math.PI - da;
      if (da > Math.PI / 2) da = Math.PI - da;
      if (da > 0.25) continue;

      const pairs = [
        [a.x2, a.y2, b.x1, b.y1],
        [a.x1, a.y1, b.x2, b.y2],
        [a.x2, a.y2, b.x2, b.y2],
        [a.x1, a.y1, b.x1, b.y1]
      ];
      for (const [ax, ay, bx, by] of pairs) {
        const gap = Math.hypot(ax - bx, ay - by);
        if (gap < minGap || gap > maxGap) continue;
        const center = { x: (ax + bx) / 2, y: (ay + by) / 2 };
        const dir = { x: (bx - ax) / gap, y: (by - ay) / gap };
        const entry = { id: `${gap < dim * 0.055 ? 'win' : 'door'}_${doors.length + windows.length}`, center, dir, width: gap };
        if (gap < dim * 0.055) { entry.type = 'window'; windows.push(entry); }
        else { entry.type = 'door'; doors.push(entry); }
        break;
      }
    }
  }
  return { doors, windows };
}

// ==================== 主入口 ====================

export async function analyzeFloorPlanImage(imageFile, onProgress) {
  const report = (s, p) => { if (onProgress) onProgress(s, p); };

  report('读取图片', 5);
  const img = await loadImage(imageFile);
  const { canvas, ctx, width: w, height: h } = imageToCanvas(img);

  report('图像预处理', 15);
  const gray = toGrayscale(ctx, w, h);
  const blurred = gaussBlur(gray, w, h);

  report('二值化', 25);
  let wallBin = adaptiveBinarize(blurred, w, h);
  wallBin = dilate(wallBin, w, h);
  wallBin = erode(wallBin, w, h);

  report('骨架化（提取中心线）', 40);
  const skeleton = zhangSuenThin(wallBin, w, h);

  report('提取墙体线段', 60);
  const minLen = Math.max(w, h) * 0.035;
  let rawLines = extractLinesFromSkeleton(skeleton, w, h, minLen);

  report('合并与吸附', 75);
  const mergeDist = Math.max(w, h) * 0.025;
  rawLines = mergeParallelLines(rawLines, mergeDist, 15);
  rawLines = snapEndpoints(rawLines, Math.max(w, h) * 0.015);

  // 转换为 floorPlan walls（Y 翻转为 Y-up，与 CAD 坐标一致）
  const walls = rawLines.map((l, i) => ({
    id: `img_wall_${i}`,
    vertices: [
      { x: l.x1, y: h - l.y1 },
      { x: l.x2, y: h - l.y2 }
    ],
    closed: false,
    layer: 'WALL',
    sourceBlock: null
  }));

  report('识别房间', 85);
  const roomBin = dilate(wallBin, w, h);
  const minRoomArea = w * h * 0.01;
  const rawRooms = detectRooms(roomBin, w, h, minRoomArea);
  const rooms = rawRooms.map(r => ({
    ...r,
    polygon: r.polygon.map(p => ({ x: p.x, y: h - p.y })),
    center: { x: r.center.x, y: h - r.center.y }
  }));

  report('推断门窗', 93);
  const dim = Math.max(w, h);
  const { doors: rawDoors, windows: rawWins } = detectOpenings(rawLines, dim);
  const doors = rawDoors.map(d => ({ ...d, center: { x: d.center.x, y: h - d.center.y } }));
  const windows = rawWins.map(d => ({ ...d, center: { x: d.center.x, y: h - d.center.y } }));

  report('分析完成', 100);

  return {
    walls,
    bounds: { minX: 0, minY: 0, maxX: w, maxY: h, width: w, height: h },
    scale: 1 / Math.max(w, h),
    layers: ['WALL'],
    rooms, doors, windows,
    sourceType: 'image',
    sourceImage: canvas.toDataURL('image/jpeg', 0.75),
    imageWidth: w,
    imageHeight: h
  };
}

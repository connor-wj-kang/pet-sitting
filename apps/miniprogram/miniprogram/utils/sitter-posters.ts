export type Canvas2DContextLike = {
  arc: (
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
  ) => void;
  arcTo: (x1: number, y1: number, x2: number, y2: number, r: number) => void;
  beginPath: () => void;
  clip: () => void;
  closePath: () => void;
  drawImage: (
    img: CanvasImageLike,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ) => void;
  ellipse: (
    x: number,
    y: number,
    rx: number,
    ry: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
  ) => void;
  fill: () => void;
  fillRect: (x: number, y: number, w: number, h: number) => void;
  fillStyle: string;
  fillText: (text: string, x: number, y: number) => void;
  font: string;
  globalAlpha: number;
  lineTo: (x: number, y: number) => void;
  lineWidth: number;
  measureText: (text: string) => { width: number };
  moveTo: (x: number, y: number) => void;
  restore: () => void;
  save: () => void;
  setLineDash: (segments: number[]) => void;
  shadowBlur: number;
  shadowColor: string;
  shadowOffsetY: number;
  stroke: () => void;
  strokeStyle: string;
  textAlign: string;
  textBaseline: string;
};

export type CanvasImageLike = {
  height: number;
  onerror: (() => void) | null;
  onload: (() => void) | null;
  src: string;
  width: number;
};

export type CanvasLike = {
  createImage: () => CanvasImageLike;
  getContext: (kind: "2d") => Canvas2DContextLike;
  height: number;
  width: number;
};

export type SitterPersonaCode =
  "HOMEMAKER" | "NEIGHBOR" | "PRO_SITTER" | "STUDENT";

export type SitterPersonaOption = {
  code: SitterPersonaCode;
  desc: string;
  label: string;
};

type SitterCardPosterInput = {
  acceptedCategories?: string[];
  avatar?: string;
  doneCount?: number;
  earlyBird?: boolean;
  extraPetPriceFen?: number;
  feedBasePriceFen?: number;
  hasIntroVideo?: boolean;
  holidayPriceFen?: number;
  intro?: string;
  name?: string;
  persona?: string;
  personaLabel?: string;
  rating?: number;
  school?: string;
  serviceCommunity?: string;
  serviceRadiusKm?: number;
  sitterTags?: string[];
  studentVerified?: boolean;
  verified?: boolean;
  walkBasePriceFen?: number;
};

type VisitReportPosterInput = {
  checkItems?: string[];
  communityLabel?: string;
  durationMinutes?: number;
  locationLabel?: string;
  note?: string;
  petName?: string;
  petType?: string;
  photoUrls?: string[];
  sitterCommunity?: string;
  sitterName?: string;
  sitterPersonaLabel?: string;
  sitterVerified?: boolean;
  visitDate?: string;
  visitTimeLabel?: string;
};

const SITTER_PERSONA_OPTIONS: SitterPersonaOption[] = [
  {
    code: "NEIGHBOR",
    desc: "本小区/1km 邻里互助，顺路连刷更方便",
    label: "同小区邻居",
  },
  {
    code: "HOMEMAKER",
    desc: "居家时间充裕，白天早午时段随时可上门",
    label: "全职宝妈",
  },
  {
    code: "STUDENT",
    desc: "在校爱宠同学，晚高峰/周末遛狗喂猫主力",
    label: "高校宠护师",
  },
  {
    code: "PRO_SITTER",
    desc: "多宠/喂药/胆小猫经验丰富，稳定接单",
    label: "资深宠护师",
  },
];

const VISIT_CHECK_ITEM_PRESETS: string[] = [
  "已添粮喂食",
  "已换鲜水",
  "已清理猫砂",
  "已陪玩互动",
  "已清理生活区",
  "已外出遛狗",
  "已按嘱喂药",
  "关门反锁确认",
];

const SITTER_TAG_PRESETS: string[] = [
  "同小区1km邻居",
  "同校校友",
  "5年养猫经验",
  "可喂药护理",
  "自带鞋套消毒",
  "温柔不怕生",
  "早晚高峰可接",
  "支持顺路连刷",
];

const PERSONA_LABEL_MAP: Record<string, string> = {
  HOMEMAKER: "全职宝妈",
  NEIGHBOR: "同小区邻居",
  PRO_SITTER: "资深宠护师",
  STUDENT: "高校宠护师",
};

const formatPersonaLabel = (code?: null | string): string =>
  PERSONA_LABEL_MAP[(code || "NEIGHBOR").toUpperCase()] ?? "同小区邻居";

const formatFenYuan = (fen?: number): string => {
  const value = Math.max(0, Number(fen || 0)) / 100;

  return Number.isInteger(value) ? String(value) : value.toFixed(0);
};

const roundRectPath = (
  ctx: Canvas2DContextLike,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void => {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
};

const drawPawBadge = (
  ctx: Canvas2DContextLike,
  cx: number,
  cy: number,
  scale: number,
  color: string,
): void => {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(cx, cy + 4 * scale, 7.5 * scale, 5.8 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  const toes: ReadonlyArray<readonly [number, number]> = [
    [-7.6, -4.4],
    [-2.8, -8.2],
    [2.8, -8.2],
    [7.6, -4.4],
  ];

  for (const [dx, dy] of toes) {
    ctx.beginPath();
    ctx.arc(cx + dx * scale, cy + dy * scale, 2.6 * scale, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
};

const wrapLines = (
  ctx: Canvas2DContextLike,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] => {
  const raw = String(text || "")
    .replace(/\r/g, "")
    .trim();

  if (!raw) {
    return [];
  }

  const lines: string[] = [];

  for (const para of raw.split("\n")) {
    let current = "";

    for (const ch of Array.from(para)) {
      const next = current + ch;

      if (ctx.measureText(next).width > maxWidth && current) {
        lines.push(current);
        current = ch;

        if (lines.length >= maxLines) {
          break;
        }
      } else {
        current = next;
      }
    }

    if (current && lines.length < maxLines) {
      lines.push(current);
    }

    if (lines.length >= maxLines) {
      break;
    }
  }

  if (lines.length === maxLines) {
    const last = lines[maxLines - 1] ?? "";
    const total = lines.join("").length;

    if (raw.replace(/\n/g, "").length > total && last.length > 2) {
      lines[maxLines - 1] = `${last.slice(0, -1)}…`;
    }
  }

  return lines;
};

const loadCanvasImage = (
  canvas: CanvasLike,
  src: string,
): Promise<CanvasImageLike | null> =>
  new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }

    const mount = (localPath: string): void => {
      const img = canvas.createImage();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = localPath;
    };

    if (/^https?:\/\//i.test(src)) {
      wx.getImageInfo({
        fail: () => resolve(null),
        src,
        success: (res) => mount(res.path),
      });
      return;
    }

    mount(src);
  });

const drawCoverImage = (
  ctx: Canvas2DContextLike,
  img: CanvasImageLike | null | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void => {
  if (!img) {
    return;
  }

  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();
  const iw = img.width || w;
  const ih = img.height || h;
  const scale = Math.max(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  ctx.restore();
};

const exportCanvasPng = (
  canvas: CanvasLike,
  width: number,
  height: number,
): Promise<string> =>
  new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas,
      destHeight: height * 2,
      destWidth: width * 2,
      fail: reject,
      fileType: "png",
      height,
      success: (res) => resolve(res.tempFilePath),
      width,
    });
  });

const renderVisitReportPoster = async (
  canvas: CanvasLike,
  report: VisitReportPosterInput,
): Promise<string> => {
  const W = 750;
  const H = 1220;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#F3EDE3";
  ctx.fillRect(0, 0, W, H);

  const pad = 34;
  const innerX = pad;
  const innerY = pad;
  const innerW = W - pad * 2;
  const innerH = H - pad * 2;

  ctx.save();
  roundRectPath(ctx, innerX, innerY, innerW, innerH, 36);
  ctx.fillStyle = "#FFFDF9";
  ctx.shadowColor = "rgba(46, 38, 34, 0.08)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  ctx.fill();
  ctx.restore();

  const cx = innerX + 38;
  const cw = innerW - 76;
  let y = innerY + 40;

  ctx.save();
  roundRectPath(ctx, cx, y, 250, 44, 22);
  ctx.fillStyle = "#EDF5F0";
  ctx.fill();
  ctx.fillStyle = "#34634C";
  ctx.font = '700 22px -apple-system, "PingFang SC", sans-serif';
  ctx.textBaseline = "middle";
  ctx.fillText("今日上门照护报告卡", cx + 24, y + 22);
  ctx.restore();

  const dateLine = [report.visitDate || "今日上门", report.visitTimeLabel || ""]
    .filter(Boolean)
    .join(" · ");
  ctx.fillStyle = "#786B62";
  ctx.font = '600 21px -apple-system, "PingFang SC", sans-serif';
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillText(dateLine, cx + cw, y + 22);
  ctx.textAlign = "left";
  y += 66;

  const petKind =
    report.petType === "DOG"
      ? "狗狗照护"
      : report.petType === "OTHER"
        ? "萌宠照护"
        : "猫咪照护";
  const petTitle = `${report.petName || "毛孩子"} · ${petKind}`;
  ctx.fillStyle = "#2E2622";
  ctx.font = '700 38px -apple-system, "PingFang SC", sans-serif';
  ctx.textBaseline = "top";
  ctx.fillText(petTitle, cx, y);
  y += 54;

  const locParts = [
    report.locationLabel || report.communityLabel || "邻里上门服务",
    report.durationMinutes ? `服务 ${String(report.durationMinutes)} 分钟` : "",
  ].filter(Boolean);
  ctx.fillStyle = "#5C5048";
  ctx.font = '500 23px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(`📍 ${locParts.join("  ·  ")}`, cx, y);
  y += 46;

  const rawPhotos = (report.photoUrls || []).slice(0, 4);
  const loaded = (
    await Promise.all(rawPhotos.map((src) => loadCanvasImage(canvas, src)))
  ).filter((img): img is CanvasImageLike => img !== null);

  if (loaded.length > 0) {
    const photoH = 380;
    const gap = 12;

    if (loaded.length === 1) {
      drawCoverImage(ctx, loaded[0], cx, y, cw, photoH, 24);
    } else if (loaded.length === 2) {
      const halfW = (cw - gap) / 2;
      drawCoverImage(ctx, loaded[0], cx, y, halfW, photoH, 22);
      drawCoverImage(ctx, loaded[1], cx + halfW + gap, y, halfW, photoH, 22);
    } else {
      const leftW = Math.round(cw * 0.56);
      const rightW = cw - leftW - gap;
      const rightH = (photoH - gap) / 2;
      drawCoverImage(ctx, loaded[0], cx, y, leftW, photoH, 22);
      drawCoverImage(ctx, loaded[1], cx + leftW + gap, y, rightW, rightH, 18);
      drawCoverImage(
        ctx,
        loaded[2],
        cx + leftW + gap,
        y + rightH + gap,
        rightW,
        rightH,
        18,
      );
    }

    y += photoH + 28;
  } else {
    ctx.save();
    roundRectPath(ctx, cx, y, cw, 168, 24);
    ctx.fillStyle = "#FAF6F0";
    ctx.fill();
    drawPawBadge(ctx, cx + 62, y + 84, 1.8, "#D46939");
    ctx.fillStyle = "#2E2622";
    ctx.font = '700 28px -apple-system, "PingFang SC", sans-serif';
    ctx.textBaseline = "top";
    ctx.fillText("毛孩子今天状态很乖哦", cx + 114, y + 48);
    ctx.fillStyle = "#786B62";
    ctx.font = '500 22px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText("所有约定照护项目已按时打卡完成", cx + 114, y + 92);
    ctx.restore();
    y += 196;
  }

  ctx.fillStyle = "#2E2622";
  ctx.font = '700 26px -apple-system, "PingFang SC", sans-serif';
  ctx.textBaseline = "top";
  ctx.fillText("照护完成打卡清单", cx, y);
  y += 42;

  const items = (report.checkItems || []).slice(0, 8);
  const colW = (cw - 14) / 2;

  for (let index = 0; index < items.length; index += 1) {
    const label = items[index] ?? "";
    const col = index % 2;
    const row = Math.floor(index / 2);
    const pillX = cx + col * (colW + 14);
    const pillY = y + row * 56;
    ctx.save();
    roundRectPath(ctx, pillX, pillY, colW, 46, 16);
    ctx.fillStyle = "#EDF5F0";
    ctx.fill();
    ctx.fillStyle = "#34634C";
    ctx.font = '600 22px -apple-system, "PingFang SC", sans-serif';
    ctx.textBaseline = "middle";
    ctx.fillText(`✓ ${label}`, pillX + 18, pillY + 23);
    ctx.restore();
  }

  y += Math.max(1, Math.ceil(items.length / 2)) * 56 + 18;

  const noteText =
    (report.note || "").trim() ||
    "进食饮水正常，已清理完毕并反复确认门窗反锁，请主人安心！";
  ctx.save();
  roundRectPath(ctx, cx, y, cw, 150, 22);
  ctx.fillStyle = "#FAF6F0";
  ctx.fill();
  ctx.fillStyle = "#5C5048";
  ctx.font = '400 24px -apple-system, "PingFang SC", sans-serif';
  ctx.textBaseline = "top";
  const noteLines = wrapLines(ctx, `“${noteText}”`, cw - 48, 3);
  let noteY = y + 24;

  for (const line of noteLines) {
    ctx.fillText(line, cx + 24, noteY);
    noteY += 38;
  }

  ctx.restore();

  const footerTop = innerY + innerH - 154;
  ctx.save();
  roundRectPath(ctx, cx, footerTop, cw, 120, 24);
  ctx.fillStyle = "#FDF0E8";
  ctx.fill();
  drawPawBadge(ctx, cx + 36, footerTop + 42, 1.1, "#D46939");
  ctx.fillStyle = "#2E2622";
  ctx.font = '700 24px -apple-system, "PingFang SC", sans-serif';
  ctx.textBaseline = "middle";
  const sitterTag = [
    report.sitterName || "邻里宠护师",
    report.sitterPersonaLabel || "同小区邻居",
    report.sitterVerified ? "已实名" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  ctx.fillText(sitterTag, cx + 64, footerTop + 42);
  ctx.fillStyle = "#A84F27";
  ctx.font = '600 20px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(
    "微信搜「喂宠到家」预约同款上门 · 平台下单享入户保障",
    cx + 24,
    footerTop + 88,
  );
  ctx.restore();

  return exportCanvasPng(canvas, W, H);
};

const renderSitterCardPoster = async (
  canvas: CanvasLike,
  card: SitterCardPosterInput,
): Promise<string> => {
  const W = 750;
  const H = 1140;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#EDF5F0";
  ctx.fillRect(0, 0, W, H);

  const pad = 34;
  const innerX = pad;
  const innerY = pad;
  const innerW = W - pad * 2;
  const innerH = H - pad * 2;

  ctx.save();
  roundRectPath(ctx, innerX, innerY, innerW, innerH, 36);
  ctx.fillStyle = "#FFFDF9";
  ctx.shadowColor = "rgba(46, 38, 34, 0.08)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  ctx.fill();
  ctx.restore();

  const cx = innerX + 38;
  const cw = innerW - 76;
  let y = innerY + 38;

  ctx.save();
  roundRectPath(ctx, cx, y, cw, 194, 28);
  ctx.fillStyle = "#FAF6F0";
  ctx.fill();
  ctx.restore();

  const avatarImg = card.avatar
    ? await loadCanvasImage(canvas, card.avatar)
    : null;
  const avatarX = cx + 26;
  const avatarY = y + 36;
  const avatarSize = 120;

  if (avatarImg) {
    drawCoverImage(
      ctx,
      avatarImg,
      avatarX,
      avatarY,
      avatarSize,
      avatarSize,
      60,
    );
  } else {
    ctx.save();
    roundRectPath(ctx, avatarX, avatarY, avatarSize, avatarSize, 60);
    ctx.fillStyle = "#437D62";
    ctx.fill();
    ctx.fillStyle = "#FFFDF9";
    ctx.font = '700 48px -apple-system, "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      (card.name || "宠").slice(0, 1),
      avatarX + avatarSize / 2,
      avatarY + avatarSize / 2,
    );
    ctx.restore();
  }

  const infoX = avatarX + avatarSize + 24;
  ctx.fillStyle = "#2E2622";
  ctx.font = '700 36px -apple-system, "PingFang SC", sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(card.name || "邻里宠护师", infoX, y + 34);

  const personaText =
    card.personaLabel || formatPersonaLabel(card.persona || "NEIGHBOR");
  const trustParts = [
    personaText,
    card.verified ? "18+ 实名核验" : "",
    card.studentVerified ? "高校认证" : "",
  ].filter(Boolean);
  ctx.fillStyle = "#34634C";
  ctx.font = '600 22px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(trustParts.join(" · "), infoX, y + 86);

  const areaText =
    card.serviceCommunity ||
    (card.school ? `${card.school}周边` : "北京邻里上门照护");
  ctx.fillStyle = "#786B62";
  ctx.font = '500 22px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(
    `📍 ${areaText} · 服务半径 ${String(card.serviceRadiusKm || 5)}km`,
    infoX,
    y + 126,
  );

  y += 224;

  ctx.fillStyle = "#2E2622";
  ctx.font = '700 28px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText("透明上门价目表", cx, y);
  ctx.fillStyle = "#A84F27";
  ctx.font = '600 22px -apple-system, "PingFang SC", sans-serif';
  ctx.textAlign = "right";
  ctx.fillText(
    card.hasIntroVideo ? "含 30 秒真人视频介绍" : "明码标价 · 放心约",
    cx + cw,
    y + 4,
  );
  ctx.textAlign = "left";
  y += 48;

  const rateItems = [
    {
      label: "上门喂养（基础价）",
      price: `¥${formatFenYuan(card.feedBasePriceFen ?? 3900)}`,
      sub: "添粮换水铲屎+拍照反馈",
    },
    {
      label: "上门遛狗（基础价）",
      price: `¥${formatFenYuan(card.walkBasePriceFen ?? 4900)}`,
      sub: "牵绳打卡+饮水排便清理",
    },
    {
      label: "多宠加价",
      price: `+¥${formatFenYuan(card.extraPetPriceFen ?? 1000)}/只`,
      sub: "同户多只毛孩子更省心",
    },
    {
      label: "法定节假日",
      price: `¥${formatFenYuan(card.holidayPriceFen ?? 5900)}`,
      sub: "春节/五一/国庆提前锁档",
    },
  ];
  const cellW = (cw - 16) / 2;
  const cellH = 132;

  for (let index = 0; index < rateItems.length; index += 1) {
    const item = rateItems[index];

    if (!item) {
      continue;
    }

    const col = index % 2;
    const row = Math.floor(index / 2);
    const rx = cx + col * (cellW + 16);
    const ry = y + row * (cellH + 16);
    ctx.save();
    roundRectPath(ctx, rx, ry, cellW, cellH, 22);
    ctx.fillStyle = row === 0 ? "#FDF0E8" : "#FAF6F0";
    ctx.fill();
    ctx.fillStyle = "#5C5048";
    ctx.font = '600 22px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText(item.label, rx + 22, ry + 22);
    ctx.fillStyle = row === 0 ? "#A84F27" : "#34634C";
    ctx.font = '700 38px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText(item.price, rx + 22, ry + 54);
    ctx.fillStyle = "#786B62";
    ctx.font = '400 19px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText(item.sub, rx + 22, ry + 102);
    ctx.restore();
  }

  y += cellH * 2 + 44;

  const tags = (card.sitterTags || []).slice(0, 6);

  if (tags.length > 0) {
    let tagX = cx;
    let tagY = y;

    for (const tag of tags) {
      ctx.font = '600 21px -apple-system, "PingFang SC", sans-serif';
      const w = Math.min(cw, ctx.measureText(tag).width + 38);

      if (tagX + w > cx + cw) {
        tagX = cx;
        tagY += 52;
      }

      ctx.save();
      roundRectPath(ctx, tagX, tagY, w, 42, 21);
      ctx.fillStyle = "#EDF5F0";
      ctx.fill();
      ctx.fillStyle = "#34634C";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, tagX + 19, tagY + 21);
      ctx.restore();
      tagX += w + 12;
    }

    y = tagY + 62;
  }

  const intro =
    (card.intro || "").trim() ||
    "同小区常住爱宠人，仔细负责，每次上门均带时间水印拍照打卡并确认门锁安全。";
  ctx.save();
  roundRectPath(ctx, cx, y, cw, 148, 22);
  ctx.fillStyle = "#FAF6F0";
  ctx.fill();
  ctx.fillStyle = "#5C5048";
  ctx.font = '400 24px -apple-system, "PingFang SC", sans-serif';
  ctx.textBaseline = "top";
  const introLines = wrapLines(ctx, `“${intro}”`, cw - 48, 3);
  let introY = y + 24;

  for (const line of introLines) {
    ctx.fillText(line, cx + 24, introY);
    introY += 38;
  }

  ctx.restore();

  const footY = innerY + innerH - 134;
  ctx.save();
  roundRectPath(ctx, cx, footY, cw, 102, 24);
  ctx.fillStyle = "#437D62";
  ctx.fill();
  drawPawBadge(ctx, cx + 38, footY + 51, 1.15, "#FFFDF9");
  ctx.fillStyle = "#FFFDF9";
  ctx.font = '700 25px -apple-system, "PingFang SC", sans-serif';
  ctx.textBaseline = "top";
  ctx.fillText("微信打开「喂宠到家」小程序直接预约", cx + 68, footY + 20);
  ctx.fillStyle = "#EDF5F0";
  ctx.font = '500 20px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(
    "平台下单享资金托管 · GPS打卡 · 入户意外保障",
    cx + 68,
    footY + 58,
  );
  ctx.restore();

  return exportCanvasPng(canvas, W, H);
};

export {
  formatFenYuan,
  formatPersonaLabel,
  renderSitterCardPoster,
  renderVisitReportPoster,
  SITTER_PERSONA_OPTIONS,
  SITTER_TAG_PRESETS,
  VISIT_CHECK_ITEM_PRESETS,
};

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

export type DateStamp = {
  day: string;
  full: string;
  monthEn: string;
};

export type MilestoneCardOptions = {
  showFooter?: boolean;
  style?: "almanac" | "film" | "timeline";
  title?: string;
};

export type MomentPostLike = {
  author?: { name?: string };
  content?: string;
  createdAt?: number | string;
  images?: Array<string | { url: string }>;
  milestoneText?: string;
  mood?: string;
  petBreed?: string;
  petName?: string;
};

export type MoodTheme = {
  accent: string;
  accentSoft: string;
  bg: string;
  cardBg: string;
  code: string;
  icon: string;
  ink: string;
  milestoneLabel?: string;
  milestonePlaceholder?: string;
  name: string;
  placeholder: string;
  prompt: string;
  sharePrefix: string;
  stamp: string;
};

export type PosterCardOptions = {
  showFooter?: boolean;
  style?: "letter" | "mood" | "polaroid";
};

export const MOOD_LIST: MoodTheme[];
export const buildShareTitle: (post: MomentPostLike) => string;
export const formatDateStamp: (value?: null | number | string) => DateStamp;
export const getMoodTheme: (code?: null | string) => MoodTheme;
export const renderMilestoneCard: (
  canvas: CanvasLike,
  posts: MomentPostLike[],
  options?: MilestoneCardOptions,
) => Promise<string>;
export const renderMilestoneShare54: (
  canvas: CanvasLike,
  posts: MomentPostLike[],
  options?: MilestoneCardOptions,
) => Promise<string>;
export const renderPosterCard: (
  canvas: CanvasLike,
  post: MomentPostLike,
  options?: PosterCardOptions,
) => Promise<string>;
export const renderShareCard54: (
  canvas: CanvasLike,
  post: MomentPostLike,
) => Promise<string>;

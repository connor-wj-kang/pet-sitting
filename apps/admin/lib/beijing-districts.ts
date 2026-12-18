export type BeijingDistrictOption = {
  adcode: string;
  centerLat: number;
  centerLng: number;
  name: string;
  shortName: string;
};

export type MapViewportMode = "all" | "urban";

export type ProjectedCoordinate = {
  inBounds: boolean;
  x: number;
  y: number;
};

export const BEIJING_DISTRICTS: readonly BeijingDistrictOption[] = [
  {
    adcode: "110108",
    centerLat: 39.992,
    centerLng: 116.298,
    name: "海淀区",
    shortName: "海淀",
  },
  {
    adcode: "110105",
    centerLat: 39.948,
    centerLng: 116.486,
    name: "朝阳区",
    shortName: "朝阳",
  },
  {
    adcode: "110114",
    centerLat: 40.155,
    centerLng: 116.265,
    name: "昌平区",
    shortName: "昌平",
  },
  {
    adcode: "110102",
    centerLat: 39.912,
    centerLng: 116.366,
    name: "西城区",
    shortName: "西城",
  },
  {
    adcode: "110101",
    centerLat: 39.928,
    centerLng: 116.416,
    name: "东城区",
    shortName: "东城",
  },
  {
    adcode: "110106",
    centerLat: 39.858,
    centerLng: 116.287,
    name: "丰台区",
    shortName: "丰台",
  },
  {
    adcode: "110107",
    centerLat: 39.906,
    centerLng: 116.195,
    name: "石景山区",
    shortName: "石景山",
  },
  {
    adcode: "110112",
    centerLat: 39.902,
    centerLng: 116.657,
    name: "通州区",
    shortName: "通州",
  },
  {
    adcode: "110113",
    centerLat: 40.129,
    centerLng: 116.654,
    name: "顺义区",
    shortName: "顺义",
  },
  {
    adcode: "110115",
    centerLat: 39.727,
    centerLng: 116.341,
    name: "大兴区",
    shortName: "大兴",
  },
  {
    adcode: "110111",
    centerLat: 39.748,
    centerLng: 116.143,
    name: "房山区",
    shortName: "房山",
  },
  {
    adcode: "110109",
    centerLat: 39.94,
    centerLng: 116.102,
    name: "门头沟区",
    shortName: "门头沟",
  },
  {
    adcode: "110117",
    centerLat: 40.14,
    centerLng: 117.121,
    name: "平谷区",
    shortName: "平谷",
  },
  {
    adcode: "110116",
    centerLat: 40.316,
    centerLng: 116.632,
    name: "怀柔区",
    shortName: "怀柔",
  },
  {
    adcode: "110118",
    centerLat: 40.377,
    centerLng: 116.843,
    name: "密云区",
    shortName: "密云",
  },
  {
    adcode: "110119",
    centerLat: 40.457,
    centerLng: 115.975,
    name: "延庆区",
    shortName: "延庆",
  },
];

export const MAP_SVG_WIDTH = 800;
export const MAP_SVG_HEIGHT = 520;
const MAP_PADDING_X = 48;
const MAP_PADDING_Y = 38;

const VIEWPORT_BOUNDS: Record<
  MapViewportMode,
  {
    maxLat: number;
    maxLng: number;
    minLat: number;
    minLng: number;
  }
> = {
  all: {
    maxLat: 40.75,
    maxLng: 117.45,
    minLat: 39.42,
    minLng: 115.42,
  },
  urban: {
    maxLat: 40.22,
    maxLng: 116.76,
    minLat: 39.68,
    minLng: 116.02,
  },
};

export const projectBeijingCoord = (
  latitude: number,
  longitude: number,
  mode: MapViewportMode,
): ProjectedCoordinate => {
  const bounds = VIEWPORT_BOUNDS[mode];
  const rawRatioX =
    (longitude - bounds.minLng) / (bounds.maxLng - bounds.minLng);
  const rawRatioY =
    (bounds.maxLat - latitude) / (bounds.maxLat - bounds.minLat);
  const inBounds =
    rawRatioX >= 0 && rawRatioX <= 1 && rawRatioY >= 0 && rawRatioY <= 1;
  const clampedX = Math.max(0, Math.min(1, rawRatioX));
  const clampedY = Math.max(0, Math.min(1, rawRatioY));
  const innerWidth = MAP_SVG_WIDTH - MAP_PADDING_X * 2;
  const innerHeight = MAP_SVG_HEIGHT - MAP_PADDING_Y * 2;

  return {
    inBounds,
    x: Math.round((MAP_PADDING_X + clampedX * innerWidth) * 10) / 10,
    y: Math.round((MAP_PADDING_Y + clampedY * innerHeight) * 10) / 10,
  };
};

export const buildAmapMarkerUrl = (
  longitude: number,
  latitude: number,
  name: string,
): string => {
  const params = new URLSearchParams({
    coordinate: "gaode",
    name,
    position: `${String(longitude)},${String(latitude)}`,
  });

  return `https://uri.amap.com/marker?${params.toString()}`;
};

export const SAMPLE_BEIJING_OPEN_DATA_CSV = [
  "公园名称,所在区,地址,公园类别,主管单位,联系电话,开放时间,遛狗政策,经度,纬度",
  "中关村森林公园,海淀区,海淀区西北旺镇唐家岭路,郊野公园,海淀区园林绿化局,010-62881234,06:00-21:00,可牵绳入内,116.2698,40.0685",
  "百望山森林公园,海淀区,海淀区黑山扈北口19号,森林公园,北京市园林绿化局,010-62884508,06:00-18:00,禁止入内,116.2624,40.0321",
  "永丰生态公园,海淀区,海淀区永丰产业基地永捷北路,城市公园,海淀区园林绿化局,,全天开放,宠物友好,116.2452,40.0758",
  "将府公园,朝阳区,朝阳区将台地区东八间房村,郊野公园,朝阳区园林绿化局,010-64331088,06:00-21:00,宠物友好,116.4978,39.9694",
  "温榆河公园（朝阳示范区）,朝阳区,朝阳区来广营北路1号,郊野公园,北京市温榆河公园管委会,010-21737733,06:00-21:00,外围绿道可遛,116.4628,40.0715",
].join("\n");

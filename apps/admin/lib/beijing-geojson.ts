import beijingDistrictsGeoJson from "@/lib/beijing-districts.geo.json";

export const BEIJING_MAP_NAME = "beijing-districts";

export const BEIJING_DISTRICT_GEO_JSON_STRING = JSON.stringify(
  beijingDistrictsGeoJson,
);

export const BEIJING_GEO_DISTRICT_NAMES: readonly string[] =
  beijingDistrictsGeoJson.features.map((feature) => feature.properties.name);

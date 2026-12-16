import { defineTable } from "convex/server";
import { v } from "convex/values";

export const petDailyTipsTable = defineTable({
  humidityPct: v.number(),
  model: v.string(),
  ownerId: v.id("users"),
  petId: v.id("pets"),
  petName: v.string(),
  species: v.string(),
  tags: v.array(v.string()),
  temperatureC: v.number(),
  tip: v.string(),
  tipDate: v.string(),
  title: v.string(),
  updatedAt: v.number(),
  weather: v.string(),
})
  .index("by_pet_id_and_tip_date", ["petId", "tipDate"])
  .index("by_owner_id_and_tip_date", ["ownerId", "tipDate"])
  .index("by_tip_date", ["tipDate"]);

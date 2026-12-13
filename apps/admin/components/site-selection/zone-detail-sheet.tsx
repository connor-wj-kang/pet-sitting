"use client";

import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation } from "convex/react";
import {
  AlertCircle,
  Building2,
  GraduationCap,
  MapPin,
  RefreshCw,
  Store,
  Trees,
} from "lucide-react";
import { useState } from "react";

import type {
  SiteSelectionPoiSample,
  SiteSelectionZoneItem,
} from "@/lib/site-selection";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { formatDateTime, getAdminErrorMessage } from "@/lib/formatters";
import { POI_SOURCE_LABELS, QUADRANT_META } from "@/lib/site-selection";

type ZoneDetailFormProps = {
  amapConfigured: boolean;
  isHydrated: boolean;
  isSyncingZone: boolean;
  onSyncZone: (zoneCode: string) => Promise<void>;
  zone: SiteSelectionZoneItem;
};

type ZoneDetailSheetProps = {
  amapConfigured: boolean;
  isHydrated: boolean;
  isSyncingZone: boolean;
  onOpenChange: (open: boolean) => void;
  onSyncZone: (zoneCode: string) => Promise<void>;
  zone: null | SiteSelectionZoneItem;
};

const parseNullableField = (
  raw: string,
  label: string,
  min: number,
  max: number,
): { error?: string; value: null | number } => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return { value: null };
  }

  const parsed = Number(trimmed);

  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    return {
      error: `${label}需为 ${String(min)} 到 ${String(max)} 之间的数字`,
      value: null,
    };
  }

  return { value: parsed };
};

const formatStudents = (count: number): string => {
  if (count >= 10_000) {
    return `约 ${(count / 10_000).toFixed(1)} 万人`;
  }

  return `约 ${String(count)} 人`;
};

const renderPoiSampleList = (
  title: string,
  samples: readonly SiteSelectionPoiSample[],
  emptyText: string,
) => {
  return (
    <div className="flex flex-col gap-2">
      <div className="text-xs font-medium text-muted-foreground">{title}</div>
      {samples.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {samples.map((poi) => (
            <li
              className="
                flex items-start justify-between gap-2 rounded-md border
                bg-muted/30 px-2.5 py-1.5 text-xs
              "
              key={`${poi.name}-${String(poi.distanceM)}`}
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate font-medium text-foreground">
                  {poi.name}
                </span>
                {poi.address.length > 0 ? (
                  <span className="truncate text-muted-foreground">
                    {poi.address}
                  </span>
                ) : null}
              </div>
              <Badge className="shrink-0 tabular-nums" variant="outline">
                {poi.distanceM > 0 ? `${String(poi.distanceM)}m` : "3km内"}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const ZoneDetailBody = ({
  amapConfigured,
  isHydrated,
  isSyncingZone,
  onSyncZone,
  zone,
}: ZoneDetailFormProps) => {
  const updateOpsOverride = useMutation(
    api.siteSelection.admin.updateZoneOpsOverride,
  );
  const [socialHeatInput, setSocialHeatInput] = useState(
    zone.socialHeatScore === null ? "" : String(zone.socialHeatScore),
  );
  const [competitorPriceInput, setCompetitorPriceInput] = useState(
    zone.competitorAvgPriceYuan === null
      ? ""
      : String(zone.competitorAvgPriceYuan),
  );
  const [promoEaseInput, setPromoEaseInput] = useState(
    zone.groundPromoEaseScore === null ? "" : String(zone.groundPromoEaseScore),
  );
  const [opsNote, setOpsNote] = useState(zone.opsNote);
  const [errorMessage, setErrorMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const quadrantMeta = QUADRANT_META[zone.quadrant];

  const handleSaveOps = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage("");

    const socialParsed = parseNullableField(
      socialHeatInput,
      "社媒平台热度分",
      0,
      100,
    );

    if (socialParsed.error) {
      setErrorMessage(socialParsed.error);
      return;
    }

    const priceParsed = parseNullableField(
      competitorPriceInput,
      "竞品上门均价",
      10,
      500,
    );

    if (priceParsed.error) {
      setErrorMessage(priceParsed.error);
      return;
    }

    const easeParsed = parseNullableField(
      promoEaseInput,
      "地推友好度分",
      0,
      100,
    );

    if (easeParsed.error) {
      setErrorMessage(easeParsed.error);
      return;
    }

    setIsSaving(true);

    try {
      await updateOpsOverride({
        competitorAvgPriceYuan: priceParsed.value,
        groundPromoEaseScore: easeParsed.value,
        opsNote,
        socialHeatScore: socialParsed.value,
        zoneCode: zone.zoneCode,
      });
      toast.add({
        description: `已保存「${zone.name}」的运营调研信号，热力排名已同步重算。`,
        title: "调研数据已更新",
        type: "success",
      });
    } catch (error) {
      const message = getAdminErrorMessage(error, "保存运营调研数据失败");

      setErrorMessage(message);
      toast.add({
        description: message,
        title: "保存失败",
        type: "error",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const scoreDimensions = [
    { label: "养宠需求热度", value: zone.petDemandScore },
    { label: "客群与消费力", value: zone.consumerPowerScore },
    { label: "5km 高校供给力", value: zone.studentSupplyScore },
    { label: "5km 履约交通", value: zone.fulfillmentScore },
    { label: "推广性价比", value: zone.promoEfficiencyScore },
  ];

  return (
    <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-4 pb-6">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={quadrantMeta.badgeVariant}>{quadrantMeta.label}</Badge>
        <Badge variant={zone.poiSource === "AMAP" ? "default" : "outline"}>
          {POI_SOURCE_LABELS[zone.poiSource]}
        </Badge>
        <Badge className="tabular-nums" variant="secondary">
          第 #{String(zone.rank)} 名 · {String(zone.totalScore)} 分
        </Badge>
      </div>

      <Alert>
        <MapPin />
        <AlertTitle>MVP 推广作战建议</AlertTitle>
        <AlertDescription>{zone.recommendedAction}</AlertDescription>
      </Alert>

      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">五维评分拆解</h3>
          <span className="text-xs text-muted-foreground tabular-nums">
            需求轴 {String(zone.demandAxisScore)} · 供给轴{" "}
            {String(zone.supplyAxisScore)}
          </span>
        </div>
        <div className="flex flex-col gap-2.5">
          {scoreDimensions.map((dim) => (
            <Progress aria-label={dim.label} key={dim.label} value={dim.value}>
              <ProgressLabel className="text-xs">{dim.label}</ProgressLabel>
              <ProgressValue className="text-xs">
                {() => `${String(dim.value)} 分`}
              </ProgressValue>
            </Progress>
          ))}
        </div>
      </div>

      <Separator />

      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <GraduationCap className="size-4 text-muted-foreground" />
            5km 半径高校大学生供给（{String(zone.campusesWithin5kmCount)} 处）
          </h3>
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatStudents(zone.estimatedStudentsWithin5km)}
          </span>
        </div>
        {zone.nearbyCampuses.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            该板块 5km 半径内暂无主要高校校区，建议依托周边{" "}
            {String(zone.subwayStationCount)} 座地铁站跨区调度宠托师。
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {zone.nearbyCampuses.slice(0, 8).map((campus) => (
              <li
                className="
                  flex items-center justify-between gap-2 rounded-md border
                  px-2.5 py-1.5 text-xs
                "
                key={campus.id}
              >
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">
                    {campus.name} · {campus.campus}
                  </span>
                  <span className="text-muted-foreground">
                    {formatStudents(campus.estimatedStudents)}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge
                    variant={
                      campus.distanceTier === "WALK_BIKE"
                        ? "default"
                        : "secondary"
                    }
                  >
                    {campus.distanceTier === "WALK_BIKE"
                      ? "3km骑行圈"
                      : "5km地铁圈"}
                  </Badge>
                  <span className="text-muted-foreground tabular-nums">
                    {String(campus.distanceKm)}km
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Separator />

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <Store className="size-4 text-muted-foreground" />
            高德 3km 周边 POI 快照
          </h3>
          <Button
            disabled={isSyncingZone}
            onClick={() => {
              void onSyncZone(zone.zoneCode);
            }}
            size="sm"
            variant="outline"
          >
            {isSyncingZone ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <RefreshCw data-icon="inline-start" />
            )}
            同步此板块高德 POI
          </Button>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-md border bg-muted/20 p-2">
            <div className="text-xs text-muted-foreground">宠物医院</div>
            <div className="text-base font-semibold tabular-nums">
              {String(zone.petHospitalCount)}
            </div>
          </div>
          <div className="rounded-md border bg-muted/20 p-2">
            <div className="text-xs text-muted-foreground">宠物店/洗护</div>
            <div className="text-base font-semibold tabular-nums">
              {String(zone.petShopCount)}
            </div>
          </div>
          <div className="rounded-md border bg-muted/20 p-2">
            <div className="text-xs text-muted-foreground">公园绿地</div>
            <div className="text-base font-semibold tabular-nums">
              {String(zone.parkCount)}
            </div>
          </div>
          <div className="rounded-md border bg-muted/20 p-2">
            <div className="text-xs text-muted-foreground">住宅小区</div>
            <div className="text-base font-semibold tabular-nums">
              {String(zone.residentialCount)}
            </div>
          </div>
          <div className="rounded-md border bg-muted/20 p-2">
            <div className="text-xs text-muted-foreground">写字楼宇</div>
            <div className="text-base font-semibold tabular-nums">
              {String(zone.officeCount)}
            </div>
          </div>
          <div className="rounded-md border bg-muted/20 p-2">
            <div className="text-xs text-muted-foreground">地铁站点</div>
            <div className="text-base font-semibold tabular-nums">
              {String(zone.subwayStationCount)}
            </div>
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
          {zone.amapSyncedAt !== null
            ? `高德最近同步：${isHydrated ? formatDateTime(zone.amapSyncedAt) : "已同步"}`
            : amapConfigured
              ? "当前展示北京先验基准值，点击上方按钮即可拉取高德 3km 实时 POI 明细。"
              : "尚未配置 AMAP_WEB_SERVICE_KEY，当前展示北京先验基准值。"}
        </p>

        <div className="flex flex-col gap-3">
          {renderPoiSampleList(
            "代表宠物医院（高付费养宠人群核心异业点）",
            zone.samplePetHospitals,
            "同步高德 POI 后将自动展示 3km 内代表宠物医院地址。",
          )}
          {renderPoiSampleList(
            "代表宠物店 / 洗护寄养（线下合作与竞品参考）",
            zone.samplePetShops,
            "同步高德 POI 后将自动展示 3km 内代表宠物店地址。",
          )}
          <div
            className="
              grid grid-cols-1 gap-3
              sm:grid-cols-2
            "
          >
            <div className="flex flex-col gap-1">
              <div
                className="
                  flex items-center gap-1 text-xs font-medium
                  text-muted-foreground
                "
              >
                <Trees className="size-3.5" />
                公园代表点
              </div>
              {zone.sampleParks.length === 0 ? (
                <span className="text-xs text-muted-foreground">
                  待高德同步
                </span>
              ) : (
                <span className="text-xs text-foreground">
                  {zone.sampleParks.map((p) => p.name).join("、")}
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <div
                className="
                  flex items-center gap-1 text-xs font-medium
                  text-muted-foreground
                "
              >
                <Building2 className="size-3.5" />
                典型地标社区
              </div>
              <span className="text-xs text-foreground">
                {zone.sampleCommunities.length > 0
                  ? zone.sampleCommunities.map((c) => c.name).join("、")
                  : zone.landmarkSummary}
              </span>
            </div>
          </div>
        </div>
      </div>

      <Separator />

      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          void handleSaveOps(event);
        }}
      >
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">运营调研增强信号（L3）</h3>
          <p className="text-xs text-muted-foreground">
            录入小红书/大众点评人工调研热度、竞品上门喂养均价与线下物业地推难易度，保存后实时融入“推广性价比”评分。
          </p>
        </div>

        {errorMessage.length > 0 ? (
          <Alert variant="destructive">
            <AlertCircle />
            <AlertTitle>输入校验未通过</AlertTitle>
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        ) : null}

        <FieldGroup>
          <div
            className="
              grid grid-cols-1 gap-3
              sm:grid-cols-3
            "
          >
            <Field>
              <FieldLabel htmlFor="zone-social-heat">
                社媒热度 (0–100)
              </FieldLabel>
              <Input
                disabled={isSaving}
                id="zone-social-heat"
                inputMode="numeric"
                onChange={(event) => {
                  setSocialHeatInput(event.target.value);
                }}
                placeholder="如 88"
                value={socialHeatInput}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="zone-competitor-price">
                竞品均价 (元)
              </FieldLabel>
              <Input
                disabled={isSaving}
                id="zone-competitor-price"
                inputMode="decimal"
                onChange={(event) => {
                  setCompetitorPriceInput(event.target.value);
                }}
                placeholder="如 65"
                value={competitorPriceInput}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="zone-promo-ease">
                地推友好度 (0–100)
              </FieldLabel>
              <Input
                disabled={isSaving}
                id="zone-promo-ease"
                inputMode="numeric"
                onChange={(event) => {
                  setPromoEaseInput(event.target.value);
                }}
                placeholder="如 82"
                value={promoEaseInput}
              />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="zone-ops-note">地推与调研备注</FieldLabel>
            <Textarea
              disabled={isSaving}
              id="zone-ops-note"
              onChange={(event) => {
                setOpsNote(event.target.value);
              }}
              placeholder="记录目标小区、物业合作情况、小红书高互动笔记或高校社团联系人..."
              rows={3}
              value={opsNote}
            />
            <FieldDescription>
              {zone.opsUpdatedAt !== null
                ? `最近更新：${zone.opsUpdatedBy || "管理员"}（${isHydrated ? formatDateTime(zone.opsUpdatedAt) : "已记录"}）`
                : "留空数值字段将自动回退使用外部 POI 先验性价比分。"}
            </FieldDescription>
          </Field>
        </FieldGroup>

        <SheetFooter className="p-0">
          <Button disabled={isSaving} type="submit">
            {isSaving ? <Spinner data-icon="inline-start" /> : null}
            保存调研数据
          </Button>
        </SheetFooter>
      </form>
    </div>
  );
};

const ZoneDetailSheet = ({
  amapConfigured,
  isHydrated,
  isSyncingZone,
  onOpenChange,
  onSyncZone,
  zone,
}: ZoneDetailSheetProps) => {
  return (
    <Sheet onOpenChange={onOpenChange} open={zone !== null}>
      <SheetContent
        className="
          flex w-full flex-col
          sm:max-w-xl
        "
        side="right"
      >
        <SheetHeader>
          <SheetTitle>
            {zone ? `${zone.name}（${zone.district}）` : "板块选址详情"}
          </SheetTitle>
          <SheetDescription>
            {zone
              ? `板块编码 ${zone.zoneCode} · 地标：${zone.landmarkSummary}`
              : "查看 5km 高校供给、高德 3km POI 与运营调研数据"}
          </SheetDescription>
        </SheetHeader>
        {zone ? (
          <ZoneDetailBody
            amapConfigured={amapConfigured}
            isHydrated={isHydrated}
            isSyncingZone={isSyncingZone}
            key={`${zone.zoneCode}-${String(zone.opsUpdatedAt ?? 0)}-${String(zone.amapSyncedAt ?? 0)}`}
            onSyncZone={onSyncZone}
            zone={zone}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
};

export default ZoneDetailSheet;

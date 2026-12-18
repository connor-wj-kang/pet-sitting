"use client";

import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useAction } from "convex/react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { BEIJING_DISTRICTS } from "@/lib/beijing-districts";
import { getAdminErrorMessage } from "@/lib/formatters";

type SyncAmapDialogProps = {
  amapConfigured: boolean;
  onOpenChange: (open: boolean) => void;
  open: boolean;
};

type SyncCategory = "ALL" | "GROOMING" | "PARK" | "VET";

const CATEGORY_OPTIONS: readonly { label: string; value: SyncCategory }[] = [
  { label: "全部（公园 + 猫狗洗浴美容 + 宠物医院）", value: "ALL" },
  { label: "仅公园 / 绿地（高德 110101）", value: "PARK" },
  { label: "仅猫狗洗浴 / 宠物美容店", value: "GROOMING" },
  { label: "仅宠物医院 / 诊所（高德 090700）", value: "VET" },
];

const PAGE_OPTIONS: readonly { label: string; value: string }[] = [
  { label: "1 页（每类最多 25 条）", value: "1" },
  { label: "2 页（每类最多 50 条）", value: "2" },
  { label: "3 页（每类最多 75 条，推荐）", value: "3" },
  { label: "5 页（每类最多 125 条）", value: "5" },
  { label: "8 页（每类最多 200 条）", value: "8" },
];

const isSyncCategory = (value: unknown): value is SyncCategory => {
  return (
    value === "ALL" ||
    value === "GROOMING" ||
    value === "PARK" ||
    value === "VET"
  );
};

const SyncAmapDialog = ({
  amapConfigured,
  onOpenChange,
  open,
}: SyncAmapDialogProps) => {
  const syncFromAmap = useAction(api.petPlaces.admin.syncFromAmap);
  const [districtAdcode, setDistrictAdcode] = useState("110108");
  const [category, setCategory] = useState<SyncCategory>("ALL");
  const [maxPages, setMaxPages] = useState("3");
  const [isSubmitting, setSubmitting] = useState(false);

  const selectedDistrictName =
    BEIJING_DISTRICTS.find((item) => item.adcode === districtAdcode)?.name ??
    "海淀区";

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (isSubmitting) {
      return;
    }

    setSubmitting(true);

    try {
      const result = await syncFromAmap({
        category,
        districtAdcode,
        maxPages: Number(maxPages),
      });

      toast.add({
        description: `拉取 ${String(result.fetched)} 条（新增 ${String(result.created)} / 更新 ${String(result.updated)} / 跳过 ${String(result.skipped)}，共请求 ${String(result.requestsMade)} 次）`,
        title: `已完成 ${result.district} 高德 POI 同步`,
        type: "success",
      });
      onOpenChange(false);
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "同步高德 POI 失败"),
        title: "同步高德 POI 失败",
        type: "error",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>从高德开放平台同步北京 POI</DialogTitle>
          <DialogDescription>
            调用高德 Web 服务 POI
            2.0（v5/place/text）按行政区拉取公园、猫狗洗浴美容店与宠物医院基础点位。重复同步不会覆盖已人工核验的遛狗政策与合作备注。
          </DialogDescription>
        </DialogHeader>

        {!amapConfigured ? (
          <Alert variant="destructive">
            <AlertCircle />
            <AlertTitle>尚未配置 AMAP_WEB_SERVICE_KEY</AlertTitle>
            <AlertDescription>
              请先在高德开放平台创建「Web 服务」Key，并在后端执行 npx convex env
              set AMAP_WEB_SERVICE_KEY &lt;你的Key&gt; 后再发起同步。
            </AlertDescription>
          </Alert>
        ) : null}

        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel>北京市行政区</FieldLabel>
              <Select
                onValueChange={(value) => {
                  if (typeof value === "string" && value.length > 0) {
                    setDistrictAdcode(value);
                  }
                }}
                value={districtAdcode}
              >
                <SelectTrigger aria-label="选择同步行政区" className="w-full">
                  <SelectValue>{selectedDistrictName}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {BEIJING_DISTRICTS.map((item) => (
                      <SelectItem key={item.adcode} value={item.adcode}>
                        {item.name}（{item.adcode}）
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldDescription>
                建议优先同步海淀区（110108）与朝阳区（110105）等核心试点区域。
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel>点位分类</FieldLabel>
              <Select
                onValueChange={(value) => {
                  if (isSyncCategory(value)) {
                    setCategory(value);
                  }
                }}
                value={category}
              >
                <SelectTrigger aria-label="选择同步点位分类" className="w-full">
                  <SelectValue>
                    {CATEGORY_OPTIONS.find((item) => item.value === category)
                      ?.label ?? "全部"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {CATEGORY_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel>每个检索计划最多翻页数</FieldLabel>
              <Select
                onValueChange={(value) => {
                  if (typeof value === "string" && value.length > 0) {
                    setMaxPages(value);
                  }
                }}
                value={maxPages}
              >
                <SelectTrigger aria-label="选择翻页上限" className="w-full">
                  <SelectValue>
                    {PAGE_OPTIONS.find((item) => item.value === maxPages)
                      ?.label ?? "3 页"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {PAGE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldDescription>
                选择「全部」时会依次查询公园、宠物洗浴、宠物美容、宠物医院 4
                组接口，自动按高德 POI ID 去重。
              </FieldDescription>
            </Field>
          </FieldGroup>

          <DialogFooter>
            <Button
              disabled={isSubmitting}
              onClick={() => {
                onOpenChange(false);
              }}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button disabled={isSubmitting || !amapConfigured} type="submit">
              {isSubmitting ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              开始同步高德 POI
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default SyncAmapDialog;

"use client";

import type { ChangeEvent, FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useAction } from "convex/react";
import { FileSpreadsheet, Upload } from "lucide-react";
import { useState } from "react";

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
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { SAMPLE_BEIJING_OPEN_DATA_CSV } from "@/lib/beijing-districts";
import { getAdminErrorMessage } from "@/lib/formatters";

type ImportOpenDataDialogProps = {
  amapConfigured: boolean;
  onOpenChange: (open: boolean) => void;
  open: boolean;
};

type PlaceCategory = "GROOMING" | "PARK" | "VET";

const CATEGORY_OPTIONS: readonly { label: string; value: PlaceCategory }[] = [
  { label: "公园 / 绿地（《北京市公园名录》）", value: "PARK" },
  { label: "猫狗洗浴 / 宠物美容", value: "GROOMING" },
  { label: "宠物医院 / 诊所", value: "VET" },
];

const isPlaceCategory = (value: unknown): value is PlaceCategory => {
  return value === "GROOMING" || value === "PARK" || value === "VET";
};

const ImportOpenDataDialog = ({
  amapConfigured,
  onOpenChange,
  open,
}: ImportOpenDataDialogProps) => {
  const importOpenData = useAction(api.petPlaces.admin.importOpenData);
  const [defaultCategory, setDefaultCategory] = useState<PlaceCategory>("PARK");
  const [geocodeMissing, setGeocodeMissing] = useState(amapConfigured);
  const [rawText, setRawText] = useState("");
  const [fileName, setFileName] = useState("");
  const [isSubmitting, setSubmitting] = useState(false);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    if (file === undefined) {
      return;
    }

    try {
      const content = await file.text();
      setRawText(content);
      setFileName(file.name);
      toast.add({
        description: file.name,
        title: "已读取文件",
        type: "success",
      });
    } catch {
      toast.add({
        description: "请确认文件为 UTF-8 编码的 CSV 或 JSON",
        title: "读取文件失败",
        type: "error",
      });
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (isSubmitting) {
      return;
    }

    if (rawText.trim().length === 0) {
      toast.add({
        description: "请先上传 CSV/JSON 文件或粘贴数据内容",
        title: "缺少数据内容",
        type: "error",
      });
      return;
    }

    setSubmitting(true);

    try {
      const result = await importOpenData({
        defaultCategory,
        geocodeMissing: amapConfigured && geocodeMissing,
        rawText,
      });

      toast.add({
        description: `解析 ${String(result.parsed)} 条（新增 ${String(result.created)} / 合并更新 ${String(result.updated)} / 补齐坐标 ${String(result.geocoded)} 条）`,
        title: "北京市公共数据导入完成",
        type: "success",
      });
      setRawText("");
      setFileName("");
      onOpenChange(false);
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "导入公共数据失败"),
        title: "导入公共数据失败",
        type: "error",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>导入北京市公共数据开放平台数据</DialogTitle>
          <DialogDescription>
            支持直接上传或粘贴从 data.beijing.gov.cn 下载的《北京市公园名录》CSV
            或 JSON（UTF-8）。系统会自动按「行政区 +
            名称」与高德点位合并，不覆盖已人工核验的遛狗政策。
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <FieldGroup>
            <div
              className="
                grid gap-4
                sm:grid-cols-2
              "
            >
              <Field>
                <FieldLabel>默认点位分类</FieldLabel>
                <Select
                  onValueChange={(value) => {
                    if (isPlaceCategory(value)) {
                      setDefaultCategory(value);
                    }
                  }}
                  value={defaultCategory}
                >
                  <SelectTrigger
                    aria-label="选择导入默认分类"
                    className="w-full"
                  >
                    <SelectValue>
                      {CATEGORY_OPTIONS.find(
                        (item) => item.value === defaultCategory,
                      )?.label ?? "公园 / 绿地"}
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
                <FieldLabel htmlFor="open-data-file">
                  上传 CSV / JSON 文件
                </FieldLabel>
                <Input
                  accept=".csv,.json,.txt"
                  id="open-data-file"
                  onChange={(event) => {
                    void handleFileChange(event);
                  }}
                  type="file"
                />
                {fileName ? (
                  <FieldDescription>已载入：{fileName}</FieldDescription>
                ) : null}
              </Field>
            </div>

            <Field>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor="open-data-raw">
                  CSV / JSON 数据内容
                </FieldLabel>
                <Button
                  onClick={() => {
                    setRawText(SAMPLE_BEIJING_OPEN_DATA_CSV);
                    setFileName("示例-北京市公园名录.csv");
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <FileSpreadsheet className="size-4" />
                  填入示例 CSV
                </Button>
              </div>
              <Textarea
                className="min-h-40 font-mono text-xs"
                id="open-data-raw"
                onChange={(event) => {
                  setRawText(event.target.value);
                }}
                placeholder="支持常见中英文表头：公园名称/名称、所在区/区县、地址、公园类别、主管单位、联系电话、开放时间、遛狗政策、经度、纬度"
                value={rawText}
              />
            </Field>

            <div
              className="
                flex items-center justify-between gap-4 rounded-lg border p-3
              "
            >
              <div className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">
                  自动调用高德地理编码补齐缺失坐标
                </span>
                <span className="text-xs text-muted-foreground">
                  {amapConfigured
                    ? "当名录未包含经纬度时自动通过高德地理编码补齐（单次导入最多补齐 40 条）"
                    : "需先配置 AMAP_WEB_SERVICE_KEY 才可启用自动补齐，当前仍可直接导入文字名录"}
                </span>
              </div>
              <Switch
                aria-label="自动调用高德地理编码补齐缺失坐标"
                checked={amapConfigured && geocodeMissing}
                disabled={!amapConfigured}
                onCheckedChange={setGeocodeMissing}
              />
            </div>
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
            <Button disabled={isSubmitting} type="submit">
              {isSubmitting ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Upload className="size-4" />
              )}
              解析并导入点位库
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default ImportOpenDataDialog;

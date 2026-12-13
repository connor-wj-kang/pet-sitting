"use client";

import type { ChangeEvent, FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation } from "convex/react";
import { AlertCircle, Download, Upload } from "lucide-react";
import { useMemo, useState } from "react";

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
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { getAdminErrorMessage } from "@/lib/formatters";
import {
  buildOpsCsvTemplate,
  downloadTextCsv,
  parseOpsCsvText,
} from "@/lib/site-selection";

type OpsCsvImportDialogProps = {
  onOpenChange: (open: boolean) => void;
  open: boolean;
};

const OpsCsvImportDialog = ({
  onOpenChange,
  open,
}: OpsCsvImportDialogProps) => {
  const importOpsCsv = useMutation(api.siteSelection.admin.importZoneOpsCsv);
  const [csvText, setCsvText] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const parsed = useMemo(() => {
    if (csvText.trim().length === 0) {
      return null;
    }

    return parseOpsCsvText(csvText);
  }, [csvText]);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    const text = await file.text();

    setCsvText(text);
    setSubmitError("");
  };

  const handleDownloadTemplate = () => {
    downloadTextCsv(
      "beijing-site-selection-ops-template.csv",
      buildOpsCsvTemplate(),
    );
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitError("");

    const result = parseOpsCsvText(csvText);

    if (result.rows.length === 0) {
      setSubmitError(
        result.errors[0] ?? "请先粘贴或上传至少 1 行有效 CSV 数据",
      );
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await importOpsCsv({
        rows: result.rows,
      });

      toast.add({
        description:
          response.skippedKeys.length > 0
            ? `已更新 ${String(response.updatedCount)} 个板块，跳过未匹配项：${response.skippedKeys.slice(0, 4).join("、")}`
            : `已成功导入并更新 ${String(response.updatedCount)} 个北京板块的调研信号。`,
        title: "CSV 调研数据导入完成",
        type: "success",
      });
      setCsvText("");
      onOpenChange(false);
    } catch (error) {
      const message = getAdminErrorMessage(error, "导入 CSV 失败");

      setSubmitError(message);
      toast.add({
        description: message,
        title: "导入失败",
        type: "error",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>批量导入运营调研 CSV（L3 增强层）</DialogTitle>
          <DialogDescription>
            支持导入小红书/闲鱼讨论热度、竞品上门喂养均价与地推友好度，按板块编码（如
            bj-cy-wangjing）或板块中文名（如 望京核心）自动匹配。
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              onClick={handleDownloadTemplate}
              size="sm"
              type="button"
              variant="outline"
            >
              <Download data-icon="inline-start" />
              下载标准 CSV 模板
            </Button>
          </div>

          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="ops-csv-file">上传 CSV 文件</FieldLabel>
              <Input
                accept=".csv,text/csv"
                disabled={isSubmitting}
                id="ops-csv-file"
                onChange={(event) => {
                  void handleFileChange(event);
                }}
                type="file"
              />
              <FieldDescription>
                列顺序：板块编码或名称, 社媒热度(0-100), 竞品均价(元),
                地推友好度(0-100), 运营备注（可留空任意数值列）。
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor="ops-csv-textarea">
                或直接粘贴 CSV 内容
              </FieldLabel>
              <Textarea
                disabled={isSubmitting}
                id="ops-csv-textarea"
                onChange={(event) => {
                  setCsvText(event.target.value);
                  setSubmitError("");
                }}
                placeholder={
                  "板块编码或名称,社媒热度(0-100),竞品上门均价(元),地推友好度(0-100),运营调研备注\nbj-cy-wangjing,92,68,86,望京小红书喂猫需求高"
                }
                rows={6}
                value={csvText}
              />
            </Field>
          </FieldGroup>

          {parsed ? (
            <Alert
              variant={parsed.errors.length > 0 ? "destructive" : "default"}
            >
              <AlertCircle />
              <AlertTitle>
                解析预览：有效 {String(parsed.rows.length)} 行
                {parsed.errors.length > 0
                  ? `，异常 ${String(parsed.errors.length)} 行`
                  : ""}
              </AlertTitle>
              <AlertDescription>
                {parsed.errors.length > 0
                  ? parsed.errors.slice(0, 3).join("；")
                  : "格式校验通过，点击下方按钮即可写入数据库并重算北京选址热力排名。"}
              </AlertDescription>
            </Alert>
          ) : null}

          {submitError.length > 0 ? (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertTitle>导入未完成</AlertTitle>
              <AlertDescription>{submitError}</AlertDescription>
            </Alert>
          ) : null}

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
            <Button
              disabled={
                isSubmitting || parsed === null || parsed.rows.length === 0
              }
              type="submit"
            >
              {isSubmitting ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Upload data-icon="inline-start" />
              )}
              确认导入
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default OpsCsvImportDialog;

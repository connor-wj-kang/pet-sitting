"use client";

import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation } from "convex/react";
import { AlertCircle, Copy, Trash2 } from "lucide-react";
import { useState } from "react";

import type { LeadDocument, LeadStatus } from "@/lib/leads";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import {
  formatLeadDateTime,
  getConvexErrorMessage,
  LEAD_ROLE_LABELS,
  LEAD_STATUS_BADGE_VARIANTS,
  LEAD_STATUS_ITEMS,
  LEAD_STATUS_LABELS,
} from "@/lib/leads";

type LeadDetailFormProps = {
  lead: LeadDocument;
  onClose: () => void;
  onRequestDelete: (lead: LeadDocument) => void;
};

type LeadDetailSheetProps = {
  lead: LeadDocument | null;
  onOpenChange: (open: boolean) => void;
  onRequestDelete: (lead: LeadDocument) => void;
};

const LeadMetadataSummary = ({
  lead,
  onCopyPhone,
}: {
  lead: LeadDocument;
  onCopyPhone: () => void;
}) => {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={LEAD_STATUS_BADGE_VARIANTS[lead.status]}>
          {LEAD_STATUS_LABELS[lead.status]}
        </Badge>
        <Badge variant="outline">{LEAD_ROLE_LABELS[lead.role]}</Badge>
        <Badge variant="outline">来源：{lead.source}</Badge>
      </div>

      <dl className="grid grid-cols-2 gap-4 text-sm">
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">手机号</dt>
          <dd className="flex items-center gap-1 font-mono">
            <span>{lead.phone}</span>
            <Button
              aria-label="复制手机号"
              onClick={onCopyPhone}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <Copy />
            </Button>
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">
            {lead.role === "student" ? "常驻区域" : "小区名称"}
          </dt>
          <dd>{lead.community || "—"}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">提交时间</dt>
          <dd className="tabular-nums">
            {formatLeadDateTime(lead._creationTime)}
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">首次联系时间</dt>
          <dd className="tabular-nums">
            {formatLeadDateTime(lead.contactedAt)}
          </dd>
        </div>
      </dl>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">用户提交备注</span>
        <p
          className="
            rounded-lg border bg-muted/40 p-3 text-sm/relaxed wrap-break-word
            whitespace-pre-wrap
          "
        >
          {lead.note || "未填写备注"}
        </p>
      </div>
    </>
  );
};

const LeadDetailFooter = ({
  isDirty,
  isSaving,
  onClose,
  onDelete,
}: {
  isDirty: boolean;
  isSaving: boolean;
  onClose: () => void;
  onDelete: () => void;
}) => {
  return (
    <SheetFooter className="border-t">
      <div
        className="
          flex w-full flex-col-reverse gap-2
          sm:flex-row sm:items-center sm:justify-between
        "
      >
        <Button
          disabled={isSaving}
          onClick={onDelete}
          type="button"
          variant="destructive"
        >
          <Trash2 data-icon="inline-start" />
          删除线索
        </Button>
        <div className="flex items-center justify-end gap-2">
          <Button
            disabled={isSaving}
            onClick={onClose}
            type="button"
            variant="outline"
          >
            取消
          </Button>
          <Button disabled={isSaving || !isDirty} type="submit">
            {isSaving ? <Spinner data-icon="inline-start" /> : null}
            {isSaving ? "保存中…" : "保存跟进"}
          </Button>
        </div>
      </div>
    </SheetFooter>
  );
};

const LeadDetailForm = ({
  lead,
  onClose,
  onRequestDelete,
}: LeadDetailFormProps) => {
  const updateLead = useMutation(api.leads.update);
  const [status, setStatus] = useState<LeadStatus>(lead.status);
  const [adminNote, setAdminNote] = useState(lead.adminNote);
  const [errorMessage, setErrorMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const isDirty =
    status !== lead.status || adminNote.trim() !== lead.adminNote.trim();

  const handleCopyPhone = async () => {
    try {
      await navigator.clipboard.writeText(lead.phone);
      toast.add({
        description: lead.phone,
        title: "已复制手机号",
        type: "success",
      });
    } catch {
      toast.add({
        description: "请手动选择手机号进行复制。",
        title: "复制失败",
        type: "error",
      });
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage("");
    setIsSaving(true);

    try {
      await updateLead({
        adminNote,
        id: lead._id,
        status,
      });

      toast.add({
        description: `已更新「${lead.name}」的跟进状态为${LEAD_STATUS_LABELS[status]}。`,
        title: "跟进记录已保存",
        type: "success",
      });
      onClose();
    } catch (error) {
      setErrorMessage(getConvexErrorMessage(error, "保存失败，请稍后重试"));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
    >
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4">
        <LeadMetadataSummary
          lead={lead}
          onCopyPhone={() => {
            void handleCopyPhone();
          }}
        />

        <Separator />

        {errorMessage ? (
          <Alert variant="destructive">
            <AlertCircle />
            <AlertTitle>保存失败</AlertTitle>
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        ) : null}

        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="detail-lead-status">跟进状态</FieldLabel>
            <Select
              items={LEAD_STATUS_ITEMS}
              onValueChange={(value) => {
                if (
                  value === "NEW" ||
                  value === "CONTACTED" ||
                  value === "CLOSED"
                ) {
                  setStatus(value);
                }
              }}
              value={status}
            >
              <SelectTrigger className="w-full" id="detail-lead-status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {LEAD_STATUS_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel htmlFor="detail-lead-admin-note">
              运营跟进备注
            </FieldLabel>
            <Textarea
              id="detail-lead-admin-note"
              maxLength={1000}
              onChange={(event) => {
                setAdminNote(event.target.value);
              }}
              placeholder="记录回访结果、小区覆盖确认情况或实名引导进度…"
              rows={5}
              value={adminNote}
            />
            <FieldDescription>
              已输入 {[...adminNote].length} / 1000 字 · 最近更新：
              {formatLeadDateTime(lead.updatedAt)}
            </FieldDescription>
          </Field>
        </FieldGroup>
      </div>

      <LeadDetailFooter
        isDirty={isDirty}
        isSaving={isSaving}
        onClose={onClose}
        onDelete={() => {
          onRequestDelete(lead);
        }}
      />
    </form>
  );
};

const LeadDetailSheet = ({
  lead,
  onOpenChange,
  onRequestDelete,
}: LeadDetailSheetProps) => {
  return (
    <Sheet onOpenChange={onOpenChange} open={lead !== null}>
      <SheetContent
        className="
          flex w-full flex-col
          sm:max-w-lg
        "
      >
        <SheetHeader>
          <SheetTitle>
            {lead ? `${lead.name} 的留资详情` : "留资详情"}
          </SheetTitle>
          <SheetDescription>
            查看申请详情并更新运营回访状态与跟进备注。
          </SheetDescription>
        </SheetHeader>
        {lead ? (
          <LeadDetailForm
            key={`${lead._id}-${String(lead.updatedAt)}`}
            lead={lead}
            onClose={() => {
              onOpenChange(false);
            }}
            onRequestDelete={onRequestDelete}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
};

export default LeadDetailSheet;

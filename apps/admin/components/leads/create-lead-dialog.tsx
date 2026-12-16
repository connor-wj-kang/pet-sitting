"use client";

import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation } from "convex/react";
import { AlertCircle } from "lucide-react";
import { useState } from "react";

import type { LeadRole } from "@/lib/leads";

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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { getConvexErrorMessage, LEAD_ROLE_ITEMS } from "@/lib/leads";

type CreateLeadDialogProps = {
  onOpenChange: (open: boolean) => void;
  open: boolean;
};

type LeadFormState = {
  community: string;
  name: string;
  note: string;
  phone: string;
  role: LeadRole;
  source: string;
};

const INITIAL_FORM: LeadFormState = {
  community: "",
  name: "",
  note: "",
  phone: "",
  role: "owner",
  source: "admin",
};

const CreateLeadDialog = ({ onOpenChange, open }: CreateLeadDialogProps) => {
  const createLead = useMutation(api.leads.admin.create);
  const [form, setForm] = useState<LeadFormState>(INITIAL_FORM);
  const [errorMessage, setErrorMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetAndClose = () => {
    setForm(INITIAL_FORM);
    setErrorMessage("");
    onOpenChange(false);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && !isSubmitting) {
      resetAndClose();
      return;
    }

    onOpenChange(nextOpen);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage("");
    setIsSubmitting(true);

    try {
      await createLead({
        community: form.community,
        name: form.name,
        note: form.note,
        phone: form.phone,
        role: form.role,
        source: form.source,
      });

      toast.add({
        description: `已录入「${form.name.trim()}」的试点留资线索。`,
        title: "线索创建成功",
        type: "success",
      });
      resetAndClose();
    } catch (error) {
      setErrorMessage(getConvexErrorMessage(error, "创建线索失败，请稍后重试"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>新建试点留资线索</DialogTitle>
          <DialogDescription>
            手动录入微信、电话或线下收集的试点申请线索，录入后立即同步至列表。
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          {errorMessage ? (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertTitle>无法提交</AlertTitle>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          <FieldGroup>
            <div
              className="
                grid gap-4
                sm:grid-cols-2
              "
            >
              <Field>
                <FieldLabel htmlFor="create-lead-role">身份</FieldLabel>
                <Select
                  items={LEAD_ROLE_ITEMS}
                  onValueChange={(value) => {
                    if (value === "owner" || value === "student") {
                      setForm((prev) => ({ ...prev, role: value }));
                    }
                  }}
                  value={form.role}
                >
                  <SelectTrigger className="w-full" id="create-lead-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {LEAD_ROLE_ITEMS.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="create-lead-source">线索来源</FieldLabel>
                <Input
                  id="create-lead-source"
                  maxLength={40}
                  onChange={(event) => {
                    setForm((prev) => ({
                      ...prev,
                      source: event.target.value,
                    }));
                  }}
                  placeholder="例如：admin / wechat / referral"
                  value={form.source}
                />
              </Field>
            </div>

            <div
              className="
                grid gap-4
                sm:grid-cols-2
              "
            >
              <Field>
                <FieldLabel htmlFor="create-lead-name">联系人姓名</FieldLabel>
                <Input
                  id="create-lead-name"
                  maxLength={40}
                  onChange={(event) => {
                    setForm((prev) => ({ ...prev, name: event.target.value }));
                  }}
                  placeholder="怎么称呼对方"
                  required
                  value={form.name}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="create-lead-phone">手机号</FieldLabel>
                <Input
                  id="create-lead-phone"
                  inputMode="numeric"
                  maxLength={20}
                  onChange={(event) => {
                    setForm((prev) => ({ ...prev, phone: event.target.value }));
                  }}
                  placeholder="11位中国大陆手机号"
                  required
                  type="tel"
                  value={form.phone}
                />
              </Field>
            </div>

            <Field>
              <FieldLabel htmlFor="create-lead-community">
                {form.role === "student" ? "常驻城市 / 区域" : "小区名称"}
              </FieldLabel>
              <Input
                id="create-lead-community"
                maxLength={80}
                onChange={(event) => {
                  setForm((prev) => ({
                    ...prev,
                    community: event.target.value,
                  }));
                }}
                placeholder={
                  form.role === "student"
                    ? "例如：海淀区 / 望京"
                    : "例如：海淀区朗润园"
                }
                value={form.community}
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="create-lead-note">申请备注</FieldLabel>
              <Textarea
                id="create-lead-note"
                maxLength={500}
                onChange={(event) => {
                  setForm((prev) => ({ ...prev, note: event.target.value }));
                }}
                placeholder="宠物类型、期望时段或补充信息"
                rows={3}
                value={form.note}
              />
              <FieldDescription>
                后台手动录入不受官网频率限制，并会自动记录至管理审计日志。
              </FieldDescription>
            </Field>
          </FieldGroup>

          <DialogFooter>
            <Button
              disabled={isSubmitting}
              onClick={resetAndClose}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button disabled={isSubmitting} type="submit">
              {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
              {isSubmitting ? "提交中…" : "确认创建"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default CreateLeadDialog;

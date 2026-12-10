"use client";

import type { FormEvent } from "react";

import { useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { getAdminErrorMessage } from "@/lib/formatters";

type ReasonDialogProps = {
  confirmLabel: string;
  confirmVariant?: "default" | "destructive";
  description: string;
  maxLength?: number;
  onConfirm: (reason: string) => Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  placeholder?: string;
  reasonLabel?: string;
  required?: boolean;
  title: string;
};

const ReasonDialog = ({
  confirmLabel,
  confirmVariant = "destructive",
  description,
  maxLength = 300,
  onConfirm,
  onOpenChange,
  open,
  placeholder = "请填写具体、可执行的原因说明...",
  reasonLabel = "处理原因",
  required = true,
  title,
}: ReasonDialogProps) => {
  const [reason, setReason] = useState("");
  const [errorMessage, setErrorMessage] = useState<null | string>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setReason("");
      setErrorMessage(null);
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = reason.trim();

    if (required && trimmed.length === 0) {
      setErrorMessage("请填写原因后再提交");
      return;
    }

    if ([...trimmed].length > maxLength) {
      setErrorMessage(`原因长度请控制在 ${String(maxLength)} 字以内`);
      return;
    }

    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      await onConfirm(trimmed);
      handleClose(false);
    } catch (error) {
      setErrorMessage(getAdminErrorMessage(error, "提交失败，请稍后重试"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog onOpenChange={handleClose} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          {errorMessage ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="action-reason-input">
                {reasonLabel}
              </FieldLabel>
              <Textarea
                disabled={isSubmitting}
                id="action-reason-input"
                maxLength={maxLength}
                onChange={(event) => {
                  setReason(event.target.value);
                }}
                placeholder={placeholder}
                required={required}
                rows={4}
                value={reason}
              />
              <FieldDescription>
                {String([...reason.trim()].length)} / {String(maxLength)} 字
              </FieldDescription>
            </Field>
          </FieldGroup>

          <DialogFooter>
            <Button
              disabled={isSubmitting}
              onClick={() => {
                handleClose(false);
              }}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={isSubmitting}
              type="submit"
              variant={confirmVariant}
            >
              {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default ReasonDialog;

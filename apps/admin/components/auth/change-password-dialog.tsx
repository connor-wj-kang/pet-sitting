"use client";

import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation } from "convex/react";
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { getAdminErrorMessage } from "@/lib/formatters";

type ChangePasswordDialogProps = {
  onOpenChange: (open: boolean) => void;
  open: boolean;
};

const ChangePasswordDialog = ({
  onOpenChange,
  open,
}: ChangePasswordDialogProps) => {
  const changePassword = useMutation(api.auth.changePassword);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [signOutOtherSessions, setSignOutOtherSessions] = useState(true);
  const [errorMessage, setErrorMessage] = useState<null | string>(null);
  const [isSaving, setIsSaving] = useState(false);

  const resetForm = () => {
    setCurrentPassword("");
    setNewPassword("");
    setErrorMessage(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    setIsSaving(true);

    try {
      const result = await changePassword({
        currentPassword,
        newPassword,
        signOutOtherSessions,
      });

      if (result.success) {
        toast.add({
          description: "密码已更新，其他设备会话已按设置处理。",
          title: "密码修改成功",
        });
        resetForm();
        onOpenChange(false);
        return;
      }

      switch (result.userError.error) {
        case "INVALID_CREDENTIALS": {
          setErrorMessage("当前密码不正确");
          break;
        }
        case "NOT_LOGGED_IN": {
          setErrorMessage("当前未登录，请重新登录后操作");
          break;
        }
        case "PASSWORD_HAS_SURROUNDING_WHITESPACE": {
          setErrorMessage("新密码首尾不能包含空格");
          break;
        }
        case "PASSWORD_TOO_COMMON": {
          setErrorMessage("新密码过于常见，请换用更复杂的密码");
          break;
        }
        case "PASSWORD_TOO_LONG": {
          setErrorMessage(
            `新密码长度不能超过 ${String(result.userError.maximumLength)} 位`,
          );
          break;
        }
        case "PASSWORD_TOO_SHORT": {
          setErrorMessage(
            `新密码至少需要 ${String(result.userError.minimumLength)} 位`,
          );
          break;
        }
        case "RATE_LIMITED": {
          setErrorMessage("操作过于频繁，请稍后重试");
          break;
        }
        default: {
          result.userError satisfies never;
          setErrorMessage("修改密码失败");
        }
      }
    } catch (error) {
      setErrorMessage(getAdminErrorMessage(error, "修改密码失败，请稍后重试"));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          resetForm();
        }
        onOpenChange(nextOpen);
      }}
      open={open}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>修改登录密码</DialogTitle>
          <DialogDescription>
            请输入当前密码以验证身份，随后设置新的安全密码。
          </DialogDescription>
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
              <FieldLabel htmlFor="current-password">当前密码</FieldLabel>
              <Input
                autoComplete="current-password"
                disabled={isSaving}
                id="current-password"
                onChange={(event) => {
                  setCurrentPassword(event.target.value);
                }}
                required
                type="password"
                value={currentPassword}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="new-password">新密码</FieldLabel>
              <Input
                autoComplete="new-password"
                disabled={isSaving}
                id="new-password"
                onChange={(event) => {
                  setNewPassword(event.target.value);
                }}
                required
                type="password"
                value={newPassword}
              />
            </Field>
            <Field orientation="horizontal">
              <FieldLabel htmlFor="sign-out-other-sessions">
                修改后注销其他设备登录会话
              </FieldLabel>
              <Switch
                checked={signOutOtherSessions}
                disabled={isSaving}
                id="sign-out-other-sessions"
                onCheckedChange={setSignOutOtherSessions}
              />
            </Field>
          </FieldGroup>

          <DialogFooter>
            <Button
              disabled={isSaving}
              onClick={() => {
                onOpenChange(false);
              }}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button disabled={isSaving} type="submit">
              {isSaving ? <Spinner data-icon="inline-start" /> : null}
              确认修改
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default ChangePasswordDialog;

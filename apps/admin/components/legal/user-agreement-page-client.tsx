"use client";

import type { FunctionReturnType } from "convex/server";
import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation, useQuery } from "convex/react";
import {
  AlertCircle,
  Eye,
  FileText,
  RotateCcw,
  Save,
  ShieldCheck,
  Undo2,
} from "lucide-react";
import { useMemo, useState } from "react";

import PageHeader from "@/components/shared/page-header";
import StatusBadge from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatDateTime, getAdminErrorMessage } from "@/lib/formatters";
import {
  countAgreementChars,
  isValidEffectiveDate,
  parseAgreementSections,
  USER_AGREEMENT_LIMITS,
} from "@/lib/user-agreement";

type UserAgreementDoc = FunctionReturnType<
  typeof api.legal.admin.getUserAgreement
>;

type UserAgreementDraft = {
  content: string;
  effectiveDate: string;
  operatorName: string;
  serviceContact: string;
  summary: string;
  title: string;
  version: string;
};

type UserAgreementEditorProps = {
  document: UserAgreementDoc;
  onOpenResetDialog: () => void;
};

const createDraftFromDocument = (
  document: UserAgreementDoc,
): UserAgreementDraft => ({
  content: document.content,
  effectiveDate: document.effectiveDate,
  operatorName: document.operatorName,
  serviceContact: document.serviceContact,
  summary: document.summary,
  title: document.title,
  version: document.version,
});

const validateDraft = (draft: UserAgreementDraft): null | string => {
  const titleLen = countAgreementChars(draft.title.trim());
  const versionLen = countAgreementChars(draft.version.trim());
  const operatorLen = countAgreementChars(draft.operatorName.trim());
  const contactLen = countAgreementChars(draft.serviceContact.trim());
  const summaryLen = countAgreementChars(draft.summary.trim());
  const contentLen = countAgreementChars(draft.content.trim());

  if (
    titleLen < USER_AGREEMENT_LIMITS.minTitleChars ||
    titleLen > USER_AGREEMENT_LIMITS.maxTitleChars
  ) {
    return "协议标题需在 2–80 字之间";
  }

  if (
    versionLen < USER_AGREEMENT_LIMITS.minVersionChars ||
    versionLen > USER_AGREEMENT_LIMITS.maxVersionChars
  ) {
    return "协议版本号需在 1–40 字之间";
  }

  if (!isValidEffectiveDate(draft.effectiveDate)) {
    return "生效日期格式不正确，请使用 YYYY-MM-DD 格式";
  }

  if (
    operatorLen < USER_AGREEMENT_LIMITS.minOperatorChars ||
    operatorLen > USER_AGREEMENT_LIMITS.maxOperatorChars
  ) {
    return "运营主体名称需在 2–100 字之间";
  }

  if (
    contactLen < USER_AGREEMENT_LIMITS.minContactChars ||
    contactLen > USER_AGREEMENT_LIMITS.maxContactChars
  ) {
    return "客服联系方式需在 2–200 字之间";
  }

  if (
    summaryLen < USER_AGREEMENT_LIMITS.minSummaryChars ||
    summaryLen > USER_AGREEMENT_LIMITS.maxSummaryChars
  ) {
    return "重点提示摘要需在 10–1000 字之间";
  }

  if (
    contentLen < USER_AGREEMENT_LIMITS.minContentChars ||
    contentLen > USER_AGREEMENT_LIMITS.maxContentChars
  ) {
    return "协议正文需在 100–50000 字之间";
  }

  return null;
};

const UserAgreementEditor = ({
  document,
  onOpenResetDialog,
}: UserAgreementEditorProps) => {
  const saveUserAgreement = useMutation(api.legal.admin.saveUserAgreement);
  const [draft, setDraft] = useState<UserAgreementDraft>(() =>
    createDraftFromDocument(document),
  );
  const [activeTab, setActiveTab] = useState<"edit" | "preview">("edit");
  const [errorMessage, setErrorMessage] = useState<null | string>(null);
  const [isSaving, setIsSaving] = useState(false);

  const parsedPreview = useMemo(
    () => parseAgreementSections(draft.content),
    [draft.content],
  );
  const contentChars = useMemo(
    () => countAgreementChars(draft.content.trim()),
    [draft.content],
  );
  const summaryChars = useMemo(
    () => countAgreementChars(draft.summary.trim()),
    [draft.summary],
  );

  const isDirty =
    draft.title !== document.title ||
    draft.version !== document.version ||
    draft.effectiveDate !== document.effectiveDate ||
    draft.operatorName !== document.operatorName ||
    draft.serviceContact !== document.serviceContact ||
    draft.summary !== document.summary ||
    draft.content !== document.content;

  const updateField = <Key extends keyof UserAgreementDraft>(
    field: Key,
    value: string,
  ) => {
    setDraft((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const handleRevertUnsaved = () => {
    setDraft(createDraftFromDocument(document));
    setErrorMessage(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const validationError = validateDraft(draft);

    if (validationError !== null) {
      setErrorMessage(validationError);
      return;
    }

    setErrorMessage(null);
    setIsSaving(true);

    try {
      const saved = await saveUserAgreement({
        content: draft.content,
        effectiveDate: draft.effectiveDate,
        operatorName: draft.operatorName,
        serviceContact: draft.serviceContact,
        summary: draft.summary,
        title: draft.title,
        version: draft.version,
      });

      toast.add({
        description: `用户协议版本 ${saved.version} 已发布，小程序端下拉刷新或重新进入即可同步生效。`,
        title: "用户协议已保存并发布",
        type: "success",
      });
    } catch (error) {
      setErrorMessage(
        getAdminErrorMessage(error, "保存用户协议失败，请稍后重试"),
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>{document.title}</CardTitle>
          <StatusBadge
            label={document.isCustomized ? "已自定义发布" : "内置默认模板"}
            status={document.isCustomized ? "ACTIVE" : "BOOKED"}
          />
          <Badge variant="outline">版本 {document.version}</Badge>
          <Badge variant="secondary">生效 {document.effectiveDate}</Badge>
        </div>
        <CardDescription>
          内容指纹：{document.contentHash.slice(0, 12)} · 最近更新：
          {document.updatedAt === null
            ? "尚未自定义发布（当前使用系统默认模板）"
            : `${formatDateTime(document.updatedAt)}（${document.updatedBy}）`}
        </CardDescription>
        <CardAction>
          <Button
            disabled={!document.isCustomized || isSaving}
            onClick={onOpenResetDialog}
            size="sm"
            type="button"
            variant="outline"
          >
            <RotateCcw data-icon="inline-start" />
            恢复默认模板
          </Button>
        </CardAction>
      </CardHeader>

      <CardContent className="flex flex-col gap-5">
        <Tabs
          onValueChange={(value: unknown) => {
            if (value === "edit" || value === "preview") {
              setActiveTab(value);
            }
          }}
          value={activeTab}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList>
              <TabsTrigger value="edit">
                <FileText />
                编辑配置
              </TabsTrigger>
              <TabsTrigger value="preview">
                <Eye />
                小程序端预览
              </TabsTrigger>
            </TabsList>

            <div
              className="
                flex flex-wrap items-center gap-2 text-xs text-muted-foreground
              "
            >
              <span>已识别 {String(parsedPreview.sections.length)} 个章节</span>
              <span>·</span>
              <span>正文 {String(contentChars)} 字</span>
              {isDirty ? (
                <>
                  <span>·</span>
                  <Badge variant="secondary">有未保存修改</Badge>
                </>
              ) : null}
            </div>
          </div>

          <TabsContent className="pt-4" value="edit">
            <form
              aria-label="用户协议配置"
              className="flex flex-col gap-5"
              noValidate
              onSubmit={(event) => {
                void handleSubmit(event);
              }}
            >
              {errorMessage ? (
                <Alert variant="destructive">
                  <AlertCircle />
                  <AlertTitle>校验或保存失败</AlertTitle>
                  <AlertDescription>{errorMessage}</AlertDescription>
                </Alert>
              ) : null}

              <div className="flex flex-col gap-3">
                <h2 className="text-sm font-medium text-foreground">
                  基础元信息与运营主体
                </h2>
                <FieldGroup
                  className="
                    grid gap-4
                    md:grid-cols-3
                  "
                >
                  <Field>
                    <FieldLabel htmlFor="ua-title">协议标题</FieldLabel>
                    <Input
                      disabled={isSaving}
                      id="ua-title"
                      maxLength={USER_AGREEMENT_LIMITS.maxTitleChars}
                      onChange={(event) => {
                        updateField("title", event.target.value);
                      }}
                      placeholder="例如：喂宠到家用户服务协议"
                      value={draft.title}
                    />
                    <FieldDescription>
                      展示于小程序页面顶部标题栏与头部卡片（2–80 字）
                    </FieldDescription>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="ua-version">协议版本号</FieldLabel>
                    <Input
                      disabled={isSaving}
                      id="ua-version"
                      maxLength={USER_AGREEMENT_LIMITS.maxVersionChars}
                      onChange={(event) => {
                        updateField("version", event.target.value);
                      }}
                      placeholder="例如：2026-12-12 或 v1.1.0"
                      value={draft.version}
                    />
                    <FieldDescription>
                      每次重要修订建议递增版本号，便于追溯留档
                    </FieldDescription>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="ua-effective-date">
                      生效日期（YYYY-MM-DD）
                    </FieldLabel>
                    <Input
                      disabled={isSaving}
                      id="ua-effective-date"
                      maxLength={10}
                      onChange={(event) => {
                        updateField("effectiveDate", event.target.value);
                      }}
                      placeholder="2026-12-12"
                      value={draft.effectiveDate}
                    />
                    <FieldDescription>
                      重大变更建议提前不少于 7 日公示并标注生效日
                    </FieldDescription>
                  </Field>
                </FieldGroup>

                <FieldGroup
                  className="
                    grid gap-4
                    md:grid-cols-2
                  "
                >
                  <Field>
                    <FieldLabel htmlFor="ua-operator-name">
                      运营主体名称
                    </FieldLabel>
                    <Input
                      disabled={isSaving}
                      id="ua-operator-name"
                      maxLength={USER_AGREEMENT_LIMITS.maxOperatorChars}
                      onChange={(event) => {
                        updateField("operatorName", event.target.value);
                      }}
                      placeholder="填写平台运营公司全称或运营团队名称"
                      value={draft.operatorName}
                    />
                    <FieldDescription>
                      用于协议页头与底部存证主体展示（2–100 字）
                    </FieldDescription>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="ua-service-contact">
                      客服与投诉联系方式
                    </FieldLabel>
                    <Input
                      disabled={isSaving}
                      id="ua-service-contact"
                      maxLength={USER_AGREEMENT_LIMITS.maxContactChars}
                      onChange={(event) => {
                        updateField("serviceContact", event.target.value);
                      }}
                      placeholder="例如：客服在线时间 09:00–21:00 / 客服邮箱"
                      value={draft.serviceContact}
                    />
                    <FieldDescription>
                      展示在协议底部联系方式区（2–200 字）
                    </FieldDescription>
                  </Field>
                </FieldGroup>
              </div>

              <Separator />

              <FieldGroup className="flex flex-col gap-5">
                <Field>
                  <FieldLabel htmlFor="ua-summary">
                    重点提示摘要（显著提示条款）
                  </FieldLabel>
                  <Textarea
                    className="min-h-28"
                    disabled={isSaving}
                    id="ua-summary"
                    onChange={(event) => {
                      updateField("summary", event.target.value);
                    }}
                    placeholder="概括平台法律定位、非医疗边界、双边费率、取消退款与管辖等核心条款"
                    rows={4}
                    value={draft.summary}
                  />
                  <FieldDescription>
                    依据《民法典》第 496 条置于小程序顶部高亮卡片展示（当前{" "}
                    {String(summaryChars)} /{" "}
                    {String(USER_AGREEMENT_LIMITS.maxSummaryChars)} 字）
                  </FieldDescription>
                </Field>

                <Field>
                  <FieldLabel htmlFor="ua-content">协议正文</FieldLabel>
                  <Textarea
                    className="min-h-96 font-mono text-xs/relaxed"
                    disabled={isSaving}
                    id="ua-content"
                    onChange={(event) => {
                      updateField("content", event.target.value);
                    }}
                    placeholder="使用“一、...”“二、...”或“第一条 ...”作为独立行标题，小程序端会自动解析为可快速跳转的章节目录卡片。"
                    rows={22}
                    value={draft.content}
                  />
                  <FieldDescription>
                    独立行以“一、”“二、”或“第X章/条”开头将自动拆分为目录章节卡片（当前{" "}
                    {String(contentChars)} /{" "}
                    {String(USER_AGREEMENT_LIMITS.maxContentChars)} 字，识别{" "}
                    {String(parsedPreview.sections.length)} 章）
                  </FieldDescription>
                </Field>
              </FieldGroup>

              <CardFooter className="justify-end gap-2 px-0 pt-2 pb-0">
                <Button
                  disabled={!isDirty || isSaving}
                  onClick={handleRevertUnsaved}
                  type="button"
                  variant="outline"
                >
                  <Undo2 data-icon="inline-start" />
                  还原未保存修改
                </Button>
                <Button disabled={isSaving} type="submit">
                  {isSaving ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <Save data-icon="inline-start" />
                  )}
                  保存并发布
                </Button>
              </CardFooter>
            </form>
          </TabsContent>

          <TabsContent className="pt-4" value="preview">
            <div className="mx-auto flex max-w-2xl flex-col gap-4">
              <div className="flex flex-col gap-2 rounded-xl border bg-card p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">平台基础协议</Badge>
                  <Badge variant="outline">
                    版本 {draft.version.trim() || "未填写"}
                  </Badge>
                </div>
                <h2 className="text-xl font-semibold text-foreground">
                  {draft.title.trim() || "未填写协议标题"}
                </h2>
                <p className="text-xs text-muted-foreground">
                  生效日期：{draft.effectiveDate.trim() || "未填写"} ·{" "}
                  {draft.operatorName.trim() || "未填写运营主体"}
                </p>
              </div>

              {draft.summary.trim() ? (
                <Alert>
                  <ShieldCheck />
                  <AlertTitle>重点提示与核心条款摘要</AlertTitle>
                  <AlertDescription className="whitespace-pre-wrap">
                    {draft.summary.trim()}
                  </AlertDescription>
                </Alert>
              ) : null}

              {parsedPreview.sections.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {parsedPreview.sections.map((section) => (
                    <Badge key={section.id} variant="outline">
                      {section.shortLabel}
                    </Badge>
                  ))}
                </div>
              ) : null}

              <ScrollArea className="h-96 rounded-xl border bg-muted/20 p-5">
                <div className="flex flex-col gap-5 pr-3">
                  {parsedPreview.preamble.length > 0 ? (
                    <div
                      className="
                        flex flex-col gap-2 text-sm/relaxed
                        text-muted-foreground
                      "
                    >
                      {parsedPreview.preamble.map((paragraph) => (
                        <p key={paragraph}>{paragraph}</p>
                      ))}
                    </div>
                  ) : null}

                  {parsedPreview.sections.map((section) => (
                    <section className="flex flex-col gap-2" key={section.id}>
                      <h3 className="text-sm font-semibold text-foreground">
                        {section.heading}
                      </h3>
                      <div
                        className="
                          flex flex-col gap-2 text-sm/relaxed
                          text-muted-foreground
                        "
                      >
                        {section.paragraphs.map((paragraph) => (
                          <p key={paragraph}>{paragraph}</p>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              </ScrollArea>

              <div
                className="
                  flex flex-col gap-1 rounded-xl border bg-card p-4 text-xs
                  text-muted-foreground
                "
              >
                <p>
                  <span className="font-medium text-foreground">
                    运营主体：
                  </span>
                  {draft.operatorName.trim() || "—"}
                </p>
                <p>
                  <span className="font-medium text-foreground">
                    客服与投诉：
                  </span>
                  {draft.serviceContact.trim() || "—"}
                </p>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
};

const UserAgreementPageClient = () => {
  const isHydrated = useHydrated();
  const document = useQuery(
    api.legal.admin.getUserAgreement,
    isHydrated ? {} : "skip",
  );
  const resetUserAgreement = useMutation(api.legal.admin.resetUserAgreement);
  const [isResetDialogOpen, setResetDialogOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const handleConfirmReset = async () => {
    setIsResetting(true);

    try {
      await resetUserAgreement({});
      setResetDialogOpen(false);
      toast.add({
        description: "已清除自定义配置并恢复为系统内置默认《用户服务协议》。",
        title: "已恢复默认模板",
        type: "success",
      });
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "恢复默认模板失败"),
        title: "操作失败",
        type: "error",
      });
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description="在线配置小程序端实时展示的平台《用户服务协议》，自动生成内容 SHA-256 存证指纹并写入管理操作审计日志。"
        title="用户协议配置"
      />

      {document === undefined ? (
        <Card>
          <CardHeader>
            <Skeleton className="h-6 w-56" />
            <Skeleton className="h-4 w-96" />
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div
              className="
                grid gap-4
                md:grid-cols-3
              "
            >
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-72 w-full" />
          </CardContent>
        </Card>
      ) : (
        <UserAgreementEditor
          document={document}
          key={`${document.contentHash}:${document.isCustomized ? "custom" : "default"}`}
          onOpenResetDialog={() => {
            setResetDialogOpen(true);
          }}
        />
      )}

      <AlertDialog onOpenChange={setResetDialogOpen} open={isResetDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认恢复默认用户协议模板？</AlertDialogTitle>
            <AlertDialogDescription>
              恢复后将移除当前自定义配置，小程序端会立即回退展示系统内置的默认《用户服务协议》，该操作会记录至审计日志。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isResetting}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={isResetting}
              onClick={() => {
                void handleConfirmReset();
              }}
              variant="destructive"
            >
              {isResetting ? <Spinner data-icon="inline-start" /> : null}
              确认恢复默认
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default UserAgreementPageClient;

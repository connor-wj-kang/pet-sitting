"use client";

import type { FunctionReturnType } from "convex/server";
import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation, useQuery } from "convex/react";
import {
  AlertCircle,
  Calculator,
  Save,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { useState } from "react";

import PageHeader from "@/components/shared/page-header";
import StatusBadge from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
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
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { useHydrated } from "@/hooks/use-hydrated";
import {
  formatBps,
  formatDateTime,
  formatFen,
  getAdminErrorMessage,
  getStatusLabel,
} from "@/lib/formatters";

type FeeRuleDraft = {
  active: boolean;
  earlyBirdQuota: string;
  ownerFeeBps: string;
  ownerFeeCapFen: string;
  ownerFeeMinFen: string;
  repeatTier2MinOrders: string;
  repeatTier2OwnerFeeBps: string;
  repeatTier2SitterFeeBps: string;
  repeatTier3MinOrders: string;
  repeatTier3OwnerFeeBps: string;
  repeatTier3OwnerFeeCapFen: string;
  repeatTier3SitterFeeBps: string;
  sitterFeeBps: string;
};

type FeeRuleEditorCardProps = {
  rule: FeeRuleItem;
};

type FeeRuleItem = FunctionReturnType<
  typeof api.marketplace.admin.listFeeRules
>[number];

type PricingPreview = {
  baseAmountFen: number;
  earlyBirdApplied: boolean;
  ownerFeeBps: number;
  ownerFeeFen: number;
  ownerPayFen: number;
  platformRevenueFen: number;
  sitterFeeBps: number;
  sitterFeeFen: number;
  sitterPayoutFen: number;
  tierLabel: string;
};

type ServiceCategory = FeeRuleItem["serviceCategory"];

const BPS_DENOMINATOR = 10_000;
const MAX_EARLY_BIRD_QUOTA = 100;
const MAX_FEE_BPS = 3000;

const parseNonNegativeInteger = (raw: string): null | number => {
  const trimmed = raw.trim();

  if (!/^\d+$/.test(trimmed)) {
    return null;
  }

  const parsed = Number.parseInt(trimmed, 10);

  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
};

const formatBpsHint = (raw: string): string => {
  const parsed = parseNonNegativeInteger(raw);

  if (parsed === null) {
    return "请输入 0–3000 之间的整数（基点）";
  }

  return `当前折合 ${formatBps(parsed)}`;
};

const formatFenHint = (raw: string, zeroMeansNoCap = false): string => {
  const parsed = parseNonNegativeInteger(raw);

  if (parsed === null) {
    return "请输入非负整数（分）";
  }

  if (zeroMeansNoCap && parsed === 0) {
    return "¥0.00（不设封顶）";
  }

  return `当前折合 ${formatFen(parsed)}`;
};

const calculatePricingPreview = (
  rule: FeeRuleItem,
  baseAmountFen: number,
  repeatCompletedOrders: number,
  earlyBirdEligible: boolean,
): PricingPreview => {
  let ownerFeeBps = rule.ownerFeeBps;
  let ownerFeeCapFen = rule.ownerFeeCapFen;
  let sitterFeeBps = rule.sitterFeeBps;
  let tierLabel = "首单标准费率";

  if (
    rule.repeatTier3MinOrders > 0 &&
    repeatCompletedOrders >= rule.repeatTier3MinOrders
  ) {
    ownerFeeBps = rule.repeatTier3OwnerFeeBps;
    ownerFeeCapFen = rule.repeatTier3OwnerFeeCapFen;
    sitterFeeBps = rule.repeatTier3SitterFeeBps;
    tierLabel = "熟人长期复购特惠";
  } else if (
    rule.repeatTier2MinOrders > 0 &&
    repeatCompletedOrders >= rule.repeatTier2MinOrders
  ) {
    ownerFeeBps = rule.repeatTier2OwnerFeeBps;
    sitterFeeBps = rule.repeatTier2SitterFeeBps;
    tierLabel = "熟人复购降佣";
  }

  let ownerFeeFen = Math.floor((baseAmountFen * ownerFeeBps) / BPS_DENOMINATOR);

  if (rule.ownerFeeMinFen > 0 && ownerFeeFen < rule.ownerFeeMinFen) {
    ownerFeeFen = rule.ownerFeeMinFen;
  }

  if (ownerFeeCapFen > 0 && ownerFeeFen > ownerFeeCapFen) {
    ownerFeeFen = ownerFeeCapFen;
  }

  let sitterFeeFen = earlyBirdEligible
    ? 0
    : Math.floor((baseAmountFen * sitterFeeBps) / BPS_DENOMINATOR);
  let earlyBirdApplied = false;

  if (earlyBirdEligible) {
    sitterFeeBps = 0;
    sitterFeeFen = 0;
    earlyBirdApplied = true;
    tierLabel = "早鸟宠护师 0 佣金";
  }

  const ownerPayFen = baseAmountFen + ownerFeeFen;
  const sitterPayoutFen = baseAmountFen - sitterFeeFen;
  const platformRevenueFen = ownerFeeFen + sitterFeeFen;

  return {
    baseAmountFen,
    earlyBirdApplied,
    ownerFeeBps,
    ownerFeeFen,
    ownerPayFen,
    platformRevenueFen,
    sitterFeeBps,
    sitterFeeFen,
    sitterPayoutFen,
    tierLabel,
  };
};

const createInitialDraft = (rule: FeeRuleItem): FeeRuleDraft => ({
  active: rule.active,
  earlyBirdQuota: String(rule.earlyBirdQuota),
  ownerFeeBps: String(rule.ownerFeeBps),
  ownerFeeCapFen: String(rule.ownerFeeCapFen),
  ownerFeeMinFen: String(rule.ownerFeeMinFen),
  repeatTier2MinOrders: String(rule.repeatTier2MinOrders),
  repeatTier2OwnerFeeBps: String(rule.repeatTier2OwnerFeeBps),
  repeatTier2SitterFeeBps: String(rule.repeatTier2SitterFeeBps),
  repeatTier3MinOrders: String(rule.repeatTier3MinOrders),
  repeatTier3OwnerFeeBps: String(rule.repeatTier3OwnerFeeBps),
  repeatTier3OwnerFeeCapFen: String(rule.repeatTier3OwnerFeeCapFen),
  repeatTier3SitterFeeBps: String(rule.repeatTier3SitterFeeBps),
  sitterFeeBps: String(rule.sitterFeeBps),
});

const FeeRuleEditorCard = ({ rule }: FeeRuleEditorCardProps) => {
  const upsertFeeRule = useMutation(api.marketplace.admin.upsertFeeRule);
  const [draft, setDraft] = useState<FeeRuleDraft>(() =>
    createInitialDraft(rule),
  );
  const [errorMessage, setErrorMessage] = useState<null | string>(null);
  const [isSaving, setIsSaving] = useState(false);

  const categoryLabel = getStatusLabel(rule.serviceCategory);
  const prefix = `fee-${rule.serviceCategory.toLowerCase()}`;

  const updateField = (
    field: Exclude<keyof FeeRuleDraft, "active">,
    value: string,
  ) => {
    setDraft((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const ownerFeeBps = parseNonNegativeInteger(draft.ownerFeeBps);
    const sitterFeeBps = parseNonNegativeInteger(draft.sitterFeeBps);
    const ownerFeeMinFen = parseNonNegativeInteger(draft.ownerFeeMinFen);
    const ownerFeeCapFen = parseNonNegativeInteger(draft.ownerFeeCapFen);
    const earlyBirdQuota = parseNonNegativeInteger(draft.earlyBirdQuota);
    const repeatTier2MinOrders = parseNonNegativeInteger(
      draft.repeatTier2MinOrders,
    );
    const repeatTier2OwnerFeeBps = parseNonNegativeInteger(
      draft.repeatTier2OwnerFeeBps,
    );
    const repeatTier2SitterFeeBps = parseNonNegativeInteger(
      draft.repeatTier2SitterFeeBps,
    );
    const repeatTier3MinOrders = parseNonNegativeInteger(
      draft.repeatTier3MinOrders,
    );
    const repeatTier3OwnerFeeBps = parseNonNegativeInteger(
      draft.repeatTier3OwnerFeeBps,
    );
    const repeatTier3SitterFeeBps = parseNonNegativeInteger(
      draft.repeatTier3SitterFeeBps,
    );
    const repeatTier3OwnerFeeCapFen = parseNonNegativeInteger(
      draft.repeatTier3OwnerFeeCapFen,
    );

    if (
      ownerFeeBps === null ||
      sitterFeeBps === null ||
      ownerFeeMinFen === null ||
      ownerFeeCapFen === null ||
      earlyBirdQuota === null ||
      repeatTier2MinOrders === null ||
      repeatTier2OwnerFeeBps === null ||
      repeatTier2SitterFeeBps === null ||
      repeatTier3MinOrders === null ||
      repeatTier3OwnerFeeBps === null ||
      repeatTier3SitterFeeBps === null ||
      repeatTier3OwnerFeeCapFen === null
    ) {
      setErrorMessage("请确保所有费率与金额字段均为非负整数");
      return;
    }

    if (
      ownerFeeBps > MAX_FEE_BPS ||
      sitterFeeBps > MAX_FEE_BPS ||
      repeatTier2OwnerFeeBps > MAX_FEE_BPS ||
      repeatTier2SitterFeeBps > MAX_FEE_BPS ||
      repeatTier3OwnerFeeBps > MAX_FEE_BPS ||
      repeatTier3SitterFeeBps > MAX_FEE_BPS
    ) {
      setErrorMessage(
        "服务费率与复购阶梯费率需控制在 0%–30%（0–3000 bps）之间",
      );
      return;
    }

    if (earlyBirdQuota > MAX_EARLY_BIRD_QUOTA) {
      setErrorMessage("早鸟免佣配额需控制在 0–100 单之间");
      return;
    }

    setErrorMessage(null);
    setIsSaving(true);

    try {
      await upsertFeeRule({
        active: draft.active,
        earlyBirdQuota,
        ownerFeeBps,
        ownerFeeCapFen,
        ownerFeeMinFen,
        repeatTier2MinOrders,
        repeatTier2OwnerFeeBps,
        repeatTier2SitterFeeBps,
        repeatTier3MinOrders,
        repeatTier3OwnerFeeBps,
        repeatTier3OwnerFeeCapFen,
        repeatTier3SitterFeeBps,
        serviceCategory: rule.serviceCategory,
        sitterFeeBps,
      });

      toast.add({
        description: `已保存「${categoryLabel}」双边服务费率与复购阶梯配置。`,
        title: "费率配置已保存",
        type: "success",
      });
    } catch (error) {
      setErrorMessage(
        getAdminErrorMessage(error, "保存费率配置失败，请稍后重试"),
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>{categoryLabel}</CardTitle>
          <Badge variant="outline">{rule.serviceCategory}</Badge>
          <StatusBadge
            label={draft.active ? "已启用" : "已停用"}
            status={draft.active ? "ACTIVE" : "DISABLED"}
          />
        </div>
        <CardDescription>
          最近更新时间：{formatDateTime(rule.updatedAt)}
        </CardDescription>
        <CardAction>
          <div className="flex items-center gap-2">
            <FieldLabel htmlFor={`${prefix}-active`}>启用规则</FieldLabel>
            <Switch
              checked={draft.active}
              disabled={isSaving}
              id={`${prefix}-active`}
              onCheckedChange={(checked) => {
                setDraft((prev) => ({
                  ...prev,
                  active: checked,
                }));
              }}
            />
          </div>
        </CardAction>
      </CardHeader>

      <form
        aria-label={`${categoryLabel}费率配置`}
        noValidate
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
      >
        <CardContent className="flex flex-col gap-5 pb-4">
          {errorMessage ? (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertTitle>校验或保存失败</AlertTitle>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-col gap-3">
            <h3 className="text-sm font-medium">首单标准费率与保底封顶</h3>
            <FieldGroup
              className="
                grid gap-4
                sm:grid-cols-2
              "
            >
              <Field>
                <FieldLabel htmlFor={`${prefix}-owner-fee-bps`}>
                  宠主服务费率（bps）
                </FieldLabel>
                <Input
                  disabled={isSaving}
                  id={`${prefix}-owner-fee-bps`}
                  max={MAX_FEE_BPS}
                  min={0}
                  onChange={(event) => {
                    updateField("ownerFeeBps", event.target.value);
                  }}
                  type="number"
                  value={draft.ownerFeeBps}
                />
                <FieldDescription>
                  {formatBpsHint(draft.ownerFeeBps)}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={`${prefix}-sitter-fee-bps`}>
                  宠托师抽佣费率（bps）
                </FieldLabel>
                <Input
                  disabled={isSaving}
                  id={`${prefix}-sitter-fee-bps`}
                  max={MAX_FEE_BPS}
                  min={0}
                  onChange={(event) => {
                    updateField("sitterFeeBps", event.target.value);
                  }}
                  type="number"
                  value={draft.sitterFeeBps}
                />
                <FieldDescription>
                  {formatBpsHint(draft.sitterFeeBps)}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={`${prefix}-owner-fee-min-fen`}>
                  宠主费保底金额（分）
                </FieldLabel>
                <Input
                  disabled={isSaving}
                  id={`${prefix}-owner-fee-min-fen`}
                  min={0}
                  onChange={(event) => {
                    updateField("ownerFeeMinFen", event.target.value);
                  }}
                  type="number"
                  value={draft.ownerFeeMinFen}
                />
                <FieldDescription>
                  {formatFenHint(draft.ownerFeeMinFen)}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={`${prefix}-owner-fee-cap-fen`}>
                  宠主费封顶金额（分）
                </FieldLabel>
                <Input
                  disabled={isSaving}
                  id={`${prefix}-owner-fee-cap-fen`}
                  min={0}
                  onChange={(event) => {
                    updateField("ownerFeeCapFen", event.target.value);
                  }}
                  type="number"
                  value={draft.ownerFeeCapFen}
                />
                <FieldDescription>
                  {formatFenHint(draft.ownerFeeCapFen, true)}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={`${prefix}-early-bird-quota`}>
                  早鸟默认免佣额度（单）
                </FieldLabel>
                <Input
                  disabled={isSaving}
                  id={`${prefix}-early-bird-quota`}
                  max={MAX_EARLY_BIRD_QUOTA}
                  min={0}
                  onChange={(event) => {
                    updateField("earlyBirdQuota", event.target.value);
                  }}
                  type="number"
                  value={draft.earlyBirdQuota}
                />
                <FieldDescription>
                  范围 0–{String(MAX_EARLY_BIRD_QUOTA)} 单
                </FieldDescription>
              </Field>
            </FieldGroup>
          </div>

          <Separator />

          <div className="flex flex-col gap-3">
            <h3 className="text-sm font-medium">二阶熟人复购折扣</h3>
            <FieldGroup
              className="
                grid gap-4
                sm:grid-cols-3
              "
            >
              <Field>
                <FieldLabel htmlFor={`${prefix}-tier2-min-orders`}>
                  门槛完成单数
                </FieldLabel>
                <Input
                  disabled={isSaving}
                  id={`${prefix}-tier2-min-orders`}
                  min={0}
                  onChange={(event) => {
                    updateField("repeatTier2MinOrders", event.target.value);
                  }}
                  type="number"
                  value={draft.repeatTier2MinOrders}
                />
                <FieldDescription>0 表示不启用</FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={`${prefix}-tier2-owner-fee-bps`}>
                  宠主费率（bps）
                </FieldLabel>
                <Input
                  disabled={isSaving}
                  id={`${prefix}-tier2-owner-fee-bps`}
                  max={MAX_FEE_BPS}
                  min={0}
                  onChange={(event) => {
                    updateField("repeatTier2OwnerFeeBps", event.target.value);
                  }}
                  type="number"
                  value={draft.repeatTier2OwnerFeeBps}
                />
                <FieldDescription>
                  {formatBpsHint(draft.repeatTier2OwnerFeeBps)}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={`${prefix}-tier2-sitter-fee-bps`}>
                  宠托师抽佣（bps）
                </FieldLabel>
                <Input
                  disabled={isSaving}
                  id={`${prefix}-tier2-sitter-fee-bps`}
                  max={MAX_FEE_BPS}
                  min={0}
                  onChange={(event) => {
                    updateField("repeatTier2SitterFeeBps", event.target.value);
                  }}
                  type="number"
                  value={draft.repeatTier2SitterFeeBps}
                />
                <FieldDescription>
                  {formatBpsHint(draft.repeatTier2SitterFeeBps)}
                </FieldDescription>
              </Field>
            </FieldGroup>
          </div>

          <Separator />

          <div className="flex flex-col gap-3">
            <h3 className="text-sm font-medium">三阶长期复购特惠</h3>
            <FieldGroup
              className="
                grid gap-4
                sm:grid-cols-2
              "
            >
              <Field>
                <FieldLabel htmlFor={`${prefix}-tier3-min-orders`}>
                  门槛完成单数
                </FieldLabel>
                <Input
                  disabled={isSaving}
                  id={`${prefix}-tier3-min-orders`}
                  min={0}
                  onChange={(event) => {
                    updateField("repeatTier3MinOrders", event.target.value);
                  }}
                  type="number"
                  value={draft.repeatTier3MinOrders}
                />
                <FieldDescription>0 表示不启用</FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={`${prefix}-tier3-owner-fee-cap-fen`}>
                  三阶宠主费封顶（分）
                </FieldLabel>
                <Input
                  disabled={isSaving}
                  id={`${prefix}-tier3-owner-fee-cap-fen`}
                  min={0}
                  onChange={(event) => {
                    updateField(
                      "repeatTier3OwnerFeeCapFen",
                      event.target.value,
                    );
                  }}
                  type="number"
                  value={draft.repeatTier3OwnerFeeCapFen}
                />
                <FieldDescription>
                  {formatFenHint(draft.repeatTier3OwnerFeeCapFen, true)}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={`${prefix}-tier3-owner-fee-bps`}>
                  宠主费率（bps）
                </FieldLabel>
                <Input
                  disabled={isSaving}
                  id={`${prefix}-tier3-owner-fee-bps`}
                  max={MAX_FEE_BPS}
                  min={0}
                  onChange={(event) => {
                    updateField("repeatTier3OwnerFeeBps", event.target.value);
                  }}
                  type="number"
                  value={draft.repeatTier3OwnerFeeBps}
                />
                <FieldDescription>
                  {formatBpsHint(draft.repeatTier3OwnerFeeBps)}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor={`${prefix}-tier3-sitter-fee-bps`}>
                  宠托师抽佣（bps）
                </FieldLabel>
                <Input
                  disabled={isSaving}
                  id={`${prefix}-tier3-sitter-fee-bps`}
                  max={MAX_FEE_BPS}
                  min={0}
                  onChange={(event) => {
                    updateField("repeatTier3SitterFeeBps", event.target.value);
                  }}
                  type="number"
                  value={draft.repeatTier3SitterFeeBps}
                />
                <FieldDescription>
                  {formatBpsHint(draft.repeatTier3SitterFeeBps)}
                </FieldDescription>
              </Field>
            </FieldGroup>
          </div>
        </CardContent>

        <CardFooter className="justify-end">
          <Button disabled={isSaving} type="submit">
            {isSaving ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <Save data-icon="inline-start" />
            )}
            保存配置
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
};

const FeeRulesPageClient = () => {
  const isHydrated = useHydrated();
  const rules = useQuery(
    api.marketplace.admin.listFeeRules,
    isHydrated ? {} : "skip",
  );
  const ensureDefaultFeeRules = useMutation(
    api.marketplace.admin.ensureDefaultFeeRules,
  );

  const [isInitializing, setIsInitializing] = useState(false);
  const [simCategory, setSimCategory] = useState<ServiceCategory>("FEEDING");
  const [simBaseYuan, setSimBaseYuan] = useState("100");
  const [simRepeatOrders, setSimRepeatOrders] = useState("0");
  const [simEarlyBird, setSimEarlyBird] = useState(false);

  const handleInitDefaults = async () => {
    setIsInitializing(true);

    try {
      await ensureDefaultFeeRules({});
      toast.add({
        description: "已初始化上门喂养与上门遛狗的默认双边费率配置。",
        title: "默认费率已初始化",
        type: "success",
      });
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "初始化默认费率失败"),
        title: "初始化失败",
        type: "error",
      });
    } finally {
      setIsInitializing(false);
    }
  };

  const renderSimulator = (availableRules: readonly FeeRuleItem[]) => {
    const selectedRule =
      availableRules.find((item) => item.serviceCategory === simCategory) ??
      availableRules[0];

    if (!selectedRule) {
      return null;
    }

    const categoryItems = availableRules.map((item) => ({
      label: getStatusLabel(item.serviceCategory),
      value: item.serviceCategory,
    }));

    const parsedYuan = Number.parseFloat(simBaseYuan);
    const baseAmountFen =
      Number.isFinite(parsedYuan) && parsedYuan > 0
        ? Math.round(parsedYuan * 100)
        : null;
    const parsedRepeatOrders = parseNonNegativeInteger(simRepeatOrders);

    const preview =
      baseAmountFen !== null && baseAmountFen > 0 && parsedRepeatOrders !== null
        ? calculatePricingPreview(
            selectedRule,
            baseAmountFen,
            parsedRepeatOrders,
            simEarlyBird,
          )
        : null;

    return (
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Calculator
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            <CardTitle>实时费用试算器</CardTitle>
          </div>
          <CardDescription>
            基于当前已保存的品类费率规则，按后端完全一致的双边分账公式实时试算每笔订单的费用拆分。
          </CardDescription>
          {preview ? (
            <CardAction>
              <Badge
                variant={preview.earlyBirdApplied ? "default" : "secondary"}
              >
                {preview.tierLabel}
              </Badge>
            </CardAction>
          ) : null}
        </CardHeader>

        <CardContent className="flex flex-col gap-5">
          <div
            className="
              grid gap-4
              sm:grid-cols-2
              lg:grid-cols-4
            "
          >
            <Field>
              <FieldLabel htmlFor="sim-category">服务品类</FieldLabel>
              <Select
                items={categoryItems}
                onValueChange={(value) => {
                  if (value === "FEEDING" || value === "WALKING") {
                    setSimCategory(value);
                  }
                }}
                value={selectedRule.serviceCategory}
              >
                <SelectTrigger className="w-full" id="sim-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {categoryItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="sim-base-amount-yuan">
                服务基准金额（元）
              </FieldLabel>
              <Input
                id="sim-base-amount-yuan"
                min={0.01}
                onChange={(event) => {
                  setSimBaseYuan(event.target.value);
                }}
                step={1}
                type="number"
                value={simBaseYuan}
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="sim-repeat-orders">
                历史复购完成单数
              </FieldLabel>
              <Input
                id="sim-repeat-orders"
                min={0}
                onChange={(event) => {
                  setSimRepeatOrders(event.target.value);
                }}
                type="number"
                value={simRepeatOrders}
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="sim-early-bird">
                早鸟 0 佣金宠托师
              </FieldLabel>
              <div className="flex h-8 items-center gap-2">
                <Switch
                  checked={simEarlyBird}
                  id="sim-early-bird"
                  onCheckedChange={setSimEarlyBird}
                />
                <span className="text-sm text-muted-foreground">
                  {simEarlyBird ? "已开启免佣" : "标准抽佣"}
                </span>
              </div>
            </Field>
          </div>

          {preview ? (
            <div
              aria-live="polite"
              className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-4"
            >
              <div
                className="
                  grid gap-4
                  sm:grid-cols-2
                  lg:grid-cols-5
                "
              >
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">
                    宠主服务费（{formatBps(preview.ownerFeeBps)}）
                  </span>
                  <span className="text-lg font-semibold tabular-nums">
                    {formatFen(preview.ownerFeeFen)}
                  </span>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">
                    宠主实付金额
                  </span>
                  <span className="text-lg font-semibold tabular-nums">
                    {formatFen(preview.ownerPayFen)}
                  </span>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">
                    宠托师抽佣（{formatBps(preview.sitterFeeBps)}）
                  </span>
                  <span className="text-lg font-semibold tabular-nums">
                    {formatFen(preview.sitterFeeFen)}
                  </span>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">
                    宠托师到手金额
                  </span>
                  <span className="text-lg font-semibold tabular-nums">
                    {formatFen(preview.sitterPayoutFen)}
                  </span>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">
                    平台总收入
                  </span>
                  <span className="text-lg font-semibold tabular-nums">
                    {formatFen(preview.platformRevenueFen)}
                  </span>
                </div>
              </div>

              <Separator />

              <p className="text-xs text-muted-foreground tabular-nums">
                分账恒等式校验：实付 {formatFen(preview.ownerPayFen)} = 基准{" "}
                {formatFen(preview.baseAmountFen)} + 宠主费{" "}
                {formatFen(preview.ownerFeeFen)} = 宠托师到手{" "}
                {formatFen(preview.sitterPayoutFen)} + 平台收入{" "}
                {formatFen(preview.platformRevenueFen)}
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              请输入大于 0 的基准金额与非负整数复购单数以实时计算费用。
            </p>
          )}
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description="配置上门喂养与上门遛狗的宠主服务费、宠托师抽佣、复购阶梯折扣与早鸟默认免佣额度。"
        title="双边服务费率配置"
      />

      {rules === undefined ? (
        <div
          className="
            grid gap-6
            xl:grid-cols-2
          "
        >
          <Skeleton className="h-96 w-full" />
          <Skeleton className="h-96 w-full" />
        </div>
      ) : rules.length === 0 ? (
        <Card>
          <CardContent>
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SlidersHorizontal />
                </EmptyMedia>
                <EmptyTitle>尚未配置双边服务费率</EmptyTitle>
                <EmptyDescription>
                  当前数据库中还没有上门喂养与上门遛狗的费率规则，请先一键初始化默认配置。
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  disabled={isInitializing}
                  onClick={() => {
                    void handleInitDefaults();
                  }}
                  type="button"
                >
                  {isInitializing ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <Sparkles data-icon="inline-start" />
                  )}
                  初始化默认费率配置
                </Button>
              </EmptyContent>
            </Empty>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          {renderSimulator(rules)}

          <div
            className="
              grid gap-6
              xl:grid-cols-2
            "
          >
            {rules.map((rule) => (
              <FeeRuleEditorCard
                key={`${rule._id}-${String(rule.updatedAt)}`}
                rule={rule}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default FeeRulesPageClient;

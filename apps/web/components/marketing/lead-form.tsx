"use client";

import type { FormEvent } from "react";

import { CheckCircle2, LoaderCircle } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Image from "next/image";
import { useEffect, useState, useTransition } from "react";

import type { LeadRole } from "@/lib/api";

import { easeOut, Reveal } from "@/components/marketing/reveal";
import { createPilotLead } from "@/lib/api";
import { PET_IMAGES } from "@/lib/images";
import { LEAD_ROLE_EVENT } from "@/lib/scroll-to-id";
import { cn } from "@/lib/utils";

type FormState = {
  community: string;
  name: string;
  note: string;
  phone: string;
  role: LeadRole;
};

const initialState: FormState = {
  community: "",
  name: "",
  note: "",
  phone: "",
  role: "owner",
};

const ROLE_OPTIONS = [
  ["owner", "宠物主人"],
  ["student", "宠护师（需实名）"],
] as const;

const LeadFormSuccess = ({
  message,
  onReset,
}: {
  message: string;
  onReset: () => void;
}) => {
  return (
    <motion.div
      animate={{ opacity: 1, scale: 1 }}
      className="
        rounded-3xl border border-trust/20 bg-trust-soft/40 p-8 text-center
      "
      exit={{ opacity: 0, scale: 0.98 }}
      initial={{ opacity: 0, scale: 0.96 }}
      key="success"
      transition={{ duration: 0.35, ease: easeOut }}
    >
      <motion.div
        animate={{ opacity: 1, scale: 1 }}
        initial={{ opacity: 0, scale: 0.6 }}
        transition={{
          damping: 18,
          delay: 0.05,
          stiffness: 320,
          type: "spring",
        }}
      >
        <CheckCircle2 aria-hidden className="mx-auto size-10 text-trust" />
      </motion.div>
      <h3 className="mt-4 text-xl font-semibold text-foreground">提交成功</h3>
      <p className="mt-2 text-sm/relaxed text-muted-foreground">{message}</p>
      <button
        className="
          mt-6 rounded-md text-sm font-semibold text-primary underline-offset-4
          hover:underline
          focus-visible:ring-2 focus-visible:ring-ring/60
          focus-visible:outline-none
        "
        onClick={onReset}
        type="button"
      >
        再提交一条
      </button>
    </motion.div>
  );
};

const LeadRoleSelector = ({
  onSelect,
  role,
}: {
  onSelect: (role: LeadRole) => void;
  role: LeadRole;
}) => {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-foreground">我是</legend>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {ROLE_OPTIONS.map(([value, label]) => (
          <button
            aria-pressed={role === value}
            className={cn(
              `
                h-11 rounded-full border text-sm font-semibold transition
                focus-visible:ring-2 focus-visible:ring-ring/60
                focus-visible:outline-none
              `,
              role === value
                ? "border-primary bg-brand-soft text-primary"
                : `
                  border-border bg-card text-muted-foreground
                  hover:border-primary/40 hover:text-foreground
                `,
            )}
            key={value}
            onClick={() => onSelect(value)}
            type="button"
          >
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
};

const LeadSubmitButton = ({
  pending,
  role,
}: {
  pending: boolean;
  role: LeadRole;
}) => {
  const submitLabel = role === "student" ? "申请成为宠护师" : "申请试点开通";

  return (
    <motion.button
      className="
        inline-flex h-12 w-full items-center justify-center gap-2 rounded-full
        bg-primary text-sm font-semibold text-primary-foreground shadow-sm
        transition
        hover:bg-primary/90
        focus-visible:ring-2 focus-visible:ring-ring/60
        focus-visible:outline-none
        disabled:opacity-60
      "
      disabled={pending}
      type="submit"
      whileTap={{ scale: pending ? 1 : 0.98 }}
    >
      {pending ? (
        <>
          <LoaderCircle aria-hidden className="size-4 animate-spin" />
          提交中…
        </>
      ) : (
        submitLabel
      )}
    </motion.button>
  );
};

const LeadFormFields = ({
  error,
  form,
  onSubmit,
  pending,
  update,
}: {
  error: string;
  form: FormState;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  pending: boolean;
  update: <K extends keyof FormState>(key: K, value: FormState[K]) => void;
}) => {
  return (
    <motion.form
      animate={{ opacity: 1, y: 0 }}
      className="space-y-5"
      exit={{ opacity: 0, y: -6 }}
      initial={{ opacity: 0, y: 8 }}
      key="form"
      noValidate
      onSubmit={onSubmit}
      transition={{ duration: 0.28, ease: easeOut }}
    >
      <LeadRoleSelector
        onSelect={(role) => update("role", role)}
        role={form.role}
      />

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-foreground">姓名</span>
        <input
          autoComplete="name"
          className="
            h-11 w-full rounded-xl border border-input bg-card px-3 text-base
            text-foreground transition outline-none
            focus:border-primary focus:ring-2 focus:ring-ring/40
            sm:text-sm
          "
          maxLength={40}
          name="name"
          onChange={(e) => update("name", e.target.value)}
          placeholder="怎么称呼您"
          required
          value={form.name}
        />
      </label>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-foreground">手机号</span>
        <input
          autoComplete="tel"
          className="
            h-11 w-full rounded-xl border border-input bg-card px-3 text-base
            text-foreground transition outline-none
            focus:border-primary focus:ring-2 focus:ring-ring/40
            sm:text-sm
          "
          inputMode="numeric"
          maxLength={20}
          name="phone"
          onChange={(e) => update("phone", e.target.value)}
          placeholder="用于运营回访"
          required
          type="tel"
          value={form.phone}
        />
      </label>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-foreground">
          {form.role === "student" ? "常驻城市 / 区域" : "小区名称"}
        </span>
        <input
          className="
            h-11 w-full rounded-xl border border-input bg-card px-3 text-base
            text-foreground transition outline-none
            focus:border-primary focus:ring-2 focus:ring-ring/40
            sm:text-sm
          "
          maxLength={80}
          name="community"
          onChange={(e) => update("community", e.target.value)}
          placeholder={
            form.role === "student"
              ? "例如：所在省市 / 常驻区域"
              : "例如：所在小区名称"
          }
          value={form.community}
        />
      </label>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-foreground">
          备注（可选）
        </span>
        <textarea
          className="
            w-full resize-none rounded-xl border border-input bg-card px-3
            py-2.5 text-base text-foreground transition outline-none
            focus:border-primary focus:ring-2 focus:ring-ring/40
            sm:text-sm
          "
          maxLength={500}
          name="note"
          onChange={(e) => update("note", e.target.value)}
          placeholder="宠物类型、期望时段或其他说明"
          rows={3}
          value={form.note}
        />
      </label>

      {error ? (
        <p
          className="
            rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive
          "
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <LeadSubmitButton pending={pending} role={form.role} />
      <p className="text-xs/relaxed text-muted-foreground">
        提交即表示你同意我们仅为试点开通与服务回访联系你。不会向第三方出售你的联系方式。
      </p>
    </motion.form>
  );
};

export const LeadForm = ({
  defaultRole = "owner",
}: {
  defaultRole?: LeadRole;
}) => {
  const [form, setForm] = useState<FormState>({
    ...initialState,
    role: defaultRole,
  });
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pending, startTransition] = useTransition();

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  useEffect(() => {
    const onRole = (event: Event) => {
      const role: unknown = (event as CustomEvent<unknown>).detail;
      if (role === "owner" || role === "student") {
        setForm((prev) => ({ ...prev, role }));
        setSuccess("");
      }
    };
    window.addEventListener(LEAD_ROLE_EVENT, onRole);
    return () => window.removeEventListener(LEAD_ROLE_EVENT, onRole);
  }, []);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setSuccess("");
    startTransition(async () => {
      try {
        const result = await createPilotLead({
          community: form.community,
          name: form.name,
          note: form.note,
          phone: form.phone,
          role: form.role,
          source: "website",
        });
        setSuccess(result.message || "已收到申请，运营将尽快与您联系");
        setForm({ ...initialState, role: form.role });
      } catch (err) {
        setError(err instanceof Error ? err.message : "提交失败，请稍后重试");
      }
    });
  };

  return (
    <AnimatePresence initial={false} mode="wait">
      {success ? (
        <LeadFormSuccess message={success} onReset={() => setSuccess("")} />
      ) : (
        <LeadFormFields
          error={error}
          form={form}
          onSubmit={onSubmit}
          pending={pending}
          update={update}
        />
      )}
    </AnimatePresence>
  );
};

export const LeadSection = () => {
  return (
    <section
      className="
        scroll-mt-20 py-24
        sm:py-32
      "
      id="lead"
    >
      <div
        className="
          mx-auto grid max-w-6xl gap-12 px-4
          sm:px-6
          lg:grid-cols-2 lg:items-start lg:gap-16
        "
      >
        <Reveal className="lg:sticky lg:top-24">
          <div className="mb-8 flex items-center -space-x-2">
            <div
              className="
                relative size-14 overflow-hidden rounded-xl ring-2
                ring-background
              "
            >
              <Image
                alt=""
                className="object-cover"
                fill
                sizes="56px"
                src={PET_IMAGES.leadDog}
              />
            </div>
            <div
              className="
                relative size-14 overflow-hidden rounded-xl ring-2
                ring-background
              "
            >
              <Image
                alt=""
                className="object-cover"
                fill
                sizes="56px"
                src={PET_IMAGES.leadCat}
              />
            </div>
            <div
              className="
                relative size-14 overflow-hidden rounded-xl ring-2
                ring-background
              "
            >
              <Image
                alt=""
                className="object-cover"
                fill
                sizes="56px"
                src={PET_IMAGES.leadKitten}
              />
            </div>
          </div>
          <h2
            className="
              text-3xl font-bold tracking-tight text-foreground
              sm:text-4xl
            "
          >
            留下联系方式，我们帮你开通
          </h2>
          <p className="mt-4 max-w-md leading-relaxed text-muted-foreground">
            各省各市扩区与宠护师招募优先处理官网留资。提交后运营会在工作日内联系，确认小区覆盖或引导完成小程序实名认证。
          </p>
          <ul className="mt-8 space-y-3 text-sm text-foreground">
            <li className="flex gap-2">
              <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
              主人：申请开通小区 / 加入试点
            </li>
            <li className="flex gap-2">
              <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-trust" />
              普通人：完成实名核验成为宠护师
            </li>
            <li className="flex gap-2">
              <span
                className="
                  mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground
                "
              />
              同一手机号 24 小时内请勿重复提交
            </li>
          </ul>
        </Reveal>
        <Reveal delay={0.1}>
          <div
            className="
              rounded-3xl border border-border/70 bg-card p-6
              sm:p-8
            "
          >
            <LeadForm />
          </div>
        </Reveal>
      </div>
    </section>
  );
};

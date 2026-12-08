"use client";

import { MapPin } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import Image from "next/image";

import { easeOut } from "@/components/marketing/reveal";
import { PET_IMAGES } from "@/lib/images";
import { onHashLinkClick } from "@/lib/scroll-to-id";

const Hero = () => {
  const reduceMotion = useReducedMotion();

  return (
    <section className="relative isolate overflow-hidden" id="top">
      <div
        className="
          relative h-72 w-full overflow-hidden
          sm:h-96
          md:absolute md:inset-0 md:h-auto
        "
      >
        <motion.div
          animate={{ scale: 1 }}
          className="absolute inset-0"
          initial={reduceMotion ? false : { scale: 1.06 }}
          transition={{ duration: 1.2, ease: easeOut }}
        >
          <Image
            alt="客厅里的金毛与猫咪，温馨居家陪伴"
            className="object-cover object-right"
            fill
            priority
            sizes="100vw"
            src={PET_IMAGES.hero}
          />
        </motion.div>
        <div
          className="
            absolute inset-0 bg-linear-to-t from-background via-background/25
            to-transparent
            md:hidden
          "
        />
        <div
          className="
            absolute inset-0 hidden bg-linear-to-r from-background
            via-background/88 to-background/12
            md:block
          "
        />
        <div
          className="
            absolute inset-0 hidden bg-linear-to-t from-background/65
            via-transparent to-background/25
            md:block
          "
        />
      </div>

      <div
        className="
          relative mx-auto flex max-w-6xl flex-col justify-center px-4 pt-6
          pb-12
          sm:px-6 sm:pt-8 sm:pb-16
          md:min-h-180 md:py-24
          lg:min-h-200
        "
      >
        <div className="max-w-xl">
          <p
            className="
              inline-flex items-center gap-1.5 text-sm text-muted-foreground
            "
          >
            <MapPin aria-hidden className="size-3.5 shrink-0" />
            各省各市已开通小区可发单
          </p>
          <h1
            className="
              mt-4 text-4xl font-bold tracking-tight text-foreground
              sm:mt-6 sm:text-5xl
              lg:text-6xl
            "
          >
            喂宠到家
          </h1>
          <p
            className="
              mt-3 text-xl font-semibold tracking-tight text-balance
              text-foreground
              sm:mt-4 sm:text-2xl
              lg:text-3xl
            "
          >
            出门在外，
            <br />
            毛孩子有人管
          </p>
          <p
            className="
              mt-4 max-w-md text-base/relaxed text-muted-foreground
              sm:mt-6 sm:text-lg/relaxed
            "
          >
            上门喂宠竞价：你设预算上限，实名核验通过的宠护师来报价，你来选人。成交前隐藏门牌，服务后照片验收。
          </p>
          <div
            className="
              mt-7 flex flex-wrap items-center gap-3
              sm:mt-8
              md:mt-10
            "
          >
            <a
              className="
                inline-flex h-12 items-center justify-center rounded-full
                bg-primary px-6 text-sm font-semibold text-primary-foreground
                shadow-sm transition
                hover:bg-primary/90
                focus-visible:ring-2 focus-visible:ring-ring/60
                focus-visible:outline-none
                active:scale-97
              "
              href="#lead"
              onClick={(e) => onHashLinkClick(e, "lead", { leadRole: "owner" })}
            >
              申请试点开通
            </a>
            <a
              className="
                inline-flex h-12 items-center justify-center rounded-full border
                border-border bg-card/85 px-6 text-sm font-semibold
                text-foreground backdrop-blur-sm transition
                hover:bg-card
                focus-visible:ring-2 focus-visible:ring-ring/60
                focus-visible:outline-none
                active:scale-97
              "
              href="#how"
              onClick={(e) => onHashLinkClick(e, "how")}
            >
              了解如何运作
            </a>
          </div>
        </div>
      </div>
    </section>
  );
};

export default Hero;

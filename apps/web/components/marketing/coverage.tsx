"use client";

import { motion, useReducedMotion } from "motion/react";
import Image from "next/image";

import { easeOut, Reveal, viewport } from "@/components/marketing/reveal";
import { PET_IMAGES } from "@/lib/images";
import { onHashLinkClick } from "@/lib/scroll-to-id";

const coverageHighlights = [
  { detail: "优先匹配 5km 内实名邻里宠护师", label: "5km 近邻优先响应" },
  { detail: "不足 5 位自动扩展至 10km 择优", label: "10km 自动扩区兜底" },
  { detail: "自由地图选点发单，不限固定片区", label: "按小区定位自由发单" },
] as const;

const Coverage = () => {
  const reduceMotion = useReducedMotion();

  return (
    <section
      className="
        scroll-mt-20 border-t border-border/60 py-24
        sm:py-32
      "
      id="coverage"
    >
      <div
        className="
          mx-auto grid max-w-6xl gap-12 px-4
          sm:px-6
          lg:grid-cols-2 lg:items-center lg:gap-16
        "
      >
        <Reveal>
          <h2
            className="
              text-3xl font-bold tracking-tight text-foreground
              sm:text-4xl
            "
          >
            覆盖各省各市已开通小区
          </h2>
          <p className="mt-4 max-w-prose leading-relaxed text-muted-foreground">
            小程序支持按地图定位自由填写小区发单，系统优先在 5
            公里内匹配实名邻里宠护师，不足时自动扩展至 10
            公里。若附近暂无活跃宠护师，留下联系方式，我们会优先协助招募开通。
          </p>
          <motion.div
            className="mt-8 inline-flex"
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.97 }}
          >
            <a
              className="
                inline-flex h-11 items-center justify-center rounded-full
                bg-primary px-5 text-sm font-semibold text-primary-foreground
                shadow-sm transition
                hover:bg-primary/90
                focus-visible:ring-2 focus-visible:ring-ring/60
                focus-visible:outline-none
                active:scale-97
              "
              href="#lead"
              onClick={(e) => onHashLinkClick(e, "lead", { leadRole: "owner" })}
            >
              申请开通我的小区
            </a>
          </motion.div>
        </Reveal>

        <Reveal delay={0.1}>
          <div
            className="
              overflow-hidden rounded-3xl border border-border/70 bg-card
            "
          >
            <div
              className="
                relative h-44 min-h-44
                sm:h-52
              "
            >
              <Image
                alt="社区家庭中的狗狗"
                className="object-cover object-top"
                fill
                sizes="(max-width: 1024px) 100vw, 420px"
                src={PET_IMAGES.dogLiving}
              />
              <div
                className="
                  absolute inset-0 bg-linear-to-t from-card via-transparent
                  to-transparent
                "
              />
            </div>
            <div
              className="
                relative -mt-6 px-5 pb-6
                sm:px-6 sm:pb-8
              "
            >
              <h3 className="text-sm font-semibold text-foreground">
                按距离智能匹配机制
              </h3>
              <ul
                className="
                  mt-4 divide-y divide-border/70 border-y border-border/70
                "
              >
                {coverageHighlights.map((item, index) => (
                  <motion.li
                    className="flex items-center justify-between gap-4 py-3.5"
                    initial={reduceMotion ? false : { x: 10 }}
                    key={item.label}
                    transition={{
                      delay: 0.06 * index,
                      duration: 0.4,
                      ease: easeOut,
                    }}
                    viewport={viewport}
                    whileInView={{ x: 0 }}
                  >
                    <span className="font-medium text-foreground">
                      {item.label}
                    </span>
                    <span className="text-xs font-medium text-trust">
                      {item.detail}
                    </span>
                  </motion.li>
                ))}
              </ul>
              <p className="mt-5 text-xs/relaxed text-muted-foreground">
                当前服务涵盖非医疗上门喂养（喂食、换水、清理猫砂/生活区、拍照反馈）与合规上门遛狗（≤15kg
                温顺犬、牵绳打卡），暂不含喂药、医疗注射、洗护与夜间入户。
              </p>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
};

export default Coverage;

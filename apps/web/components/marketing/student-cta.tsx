"use client";

import { motion } from "motion/react";
import Image from "next/image";

import { Reveal } from "@/components/marketing/reveal";
import { PET_IMAGES } from "@/lib/images";
import { onHashLinkClick } from "@/lib/scroll-to-id";

const StudentCta = () => {
  return (
    <section
      className="
        scroll-mt-20 px-4 py-8
        sm:px-6 sm:py-10
      "
      id="students"
    >
      <Reveal>
        <div
          className="
            relative mx-auto max-w-6xl overflow-hidden rounded-3xl bg-trust
            text-trust-foreground shadow-md
          "
        >
          <div
            className="
              pointer-events-none absolute inset-y-0 right-0 w-full
              sm:w-2/3
              lg:w-1/2
            "
          >
            <Image
              alt="沙发上相依的狗狗与猫咪"
              className="object-cover object-center"
              fill
              sizes="(max-width: 640px) 100vw, (max-width: 1024px) 66vw, 620px"
              src={PET_IMAGES.sofaFriends}
            />
            <div
              className="
                absolute inset-0 hidden bg-linear-to-r from-trust from-10%
                via-trust/50 via-30% to-transparent to-60%
                sm:block
              "
            />
            <div
              className="
                absolute inset-0 bg-linear-to-t from-trust from-45% via-trust/70
                via-70% to-trust/20
                sm:hidden
              "
            />
          </div>

          <div
            className="
              relative min-h-72 px-6 py-12
              sm:min-h-0 sm:max-w-1/2 sm:px-10 sm:py-16
              lg:py-20
            "
          >
            <h2
              className="
                text-3xl font-bold tracking-tight
                sm:text-4xl
              "
            >
              用碎片时间，服务附近毛孩子
            </h2>
            <p
              className="
                mt-4 max-w-md text-base/relaxed text-trust-foreground/90
              "
            >
              普通人完成成年实名核验后即可成为宠护师，浏览附近任务并报价。报价时可见预计到手金额；履约后按规则结算。
            </p>
            <motion.div
              className="mt-8 inline-flex"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.97 }}
            >
              <a
                className="
                  inline-flex h-11 items-center justify-center rounded-full
                  bg-trust-foreground px-5 text-sm font-semibold text-trust
                  shadow-sm transition
                  hover:bg-trust-foreground/90
                  focus-visible:ring-2 focus-visible:ring-trust-foreground/70
                  focus-visible:outline-none
                "
                href="#lead"
                onClick={(e) =>
                  onHashLinkClick(e, "lead", { leadRole: "student" })
                }
              >
                申请成为宠护师
              </a>
            </motion.div>
          </div>
        </div>
      </Reveal>
    </section>
  );
};

export default StudentCta;

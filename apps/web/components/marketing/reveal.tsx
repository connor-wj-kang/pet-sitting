"use client";

import type { HTMLMotionProps } from "motion/react";
import type { ReactNode } from "react";

import { motion, useReducedMotion } from "motion/react";

const easeOut = [0.23, 1, 0.32, 1] as const;

const viewport = { amount: 0.22, margin: "0px 0px -40px 0px", once: true };

type RevealProps = Omit<HTMLMotionProps<"div">, "children"> & {
  children: ReactNode;
  className?: string;
  delay?: number;
};

export const Reveal = ({
  children,
  className,
  delay = 0,
  ...props
}: RevealProps) => {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      className={className}
      initial={reduceMotion ? false : { y: 12 }}
      transition={{ delay, duration: 0.45, ease: easeOut }}
      viewport={viewport}
      whileInView={{ y: 0 }}
      {...props}
    >
      {children}
    </motion.div>
  );
};

export { easeOut, viewport };

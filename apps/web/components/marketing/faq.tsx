"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";

import { Reveal } from "@/components/marketing/reveal";
import { FAQS } from "@/lib/faq";
import { cn } from "@/lib/utils";

const Faq = () => {
  const [open, setOpen] = useState<null | number>(0);

  return (
    <section
      className="
        scroll-mt-20 border-t border-border/60 bg-card py-24
        sm:py-32
      "
      id="faq"
    >
      <div
        className="
          mx-auto max-w-3xl px-4
          sm:px-6
        "
      >
        <Reveal>
          <h2
            className="
              text-3xl font-bold tracking-tight text-foreground
              sm:text-4xl
            "
          >
            先把关键顾虑说清楚
          </h2>
        </Reveal>
        <Reveal
          className="mt-12 divide-y divide-border/70 border-y border-border/70"
          delay={0.08}
        >
          {FAQS.map((item, index) => {
            const isOpen = open === index;
            const panelId = `faq-panel-${index}`;
            const buttonId = `faq-button-${index}`;

            return (
              <div key={item.q}>
                <button
                  aria-controls={panelId}
                  aria-expanded={isOpen}
                  className={cn(
                    `
                      flex w-full items-center justify-between gap-4 py-5
                      text-left text-base transition-colors outline-none
                      focus-visible:ring-2 focus-visible:ring-ring/60
                      sm:text-lg
                    `,
                    isOpen
                      ? "font-semibold text-foreground"
                      : `
                        font-medium text-foreground/90
                        hover:text-foreground
                      `,
                  )}
                  id={buttonId}
                  onClick={() => setOpen(isOpen ? null : index)}
                  type="button"
                >
                  {item.q}
                  <ChevronDown
                    aria-hidden
                    className={cn(
                      `
                        size-5 shrink-0 text-muted-foreground
                        transition-transform duration-200
                      `,
                      isOpen && "rotate-180",
                    )}
                  />
                </button>
                <div
                  aria-labelledby={buttonId}
                  className={cn(
                    "overflow-hidden transition-all duration-200 ease-out",
                    isOpen
                      ? "max-h-96 opacity-100"
                      : "invisible max-h-0 opacity-0",
                  )}
                  id={panelId}
                  role="region"
                >
                  <p
                    className="
                      max-w-prose pb-5 text-sm/relaxed text-muted-foreground
                    "
                  >
                    {item.a}
                  </p>
                </div>
              </div>
            );
          })}
        </Reveal>
      </div>
    </section>
  );
};

export default Faq;

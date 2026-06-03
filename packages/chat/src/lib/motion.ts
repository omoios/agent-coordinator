import type { Transition, Variants } from "motion/react";

// JS values mirror CSS --ease/--dur tokens in styles.css.
// CSS = ambient (hover, press, open/close). Motion = orchestration (stagger, layout, enter/exit).

/** `[0.16, 1, 0.3, 1]` — matches `--ease-out` */
export const easeOut: [number, number, number, number] = [0.16, 1, 0.3, 1];
/** `[0.32, 0.72, 0, 1]` — matches `--ease` */
export const ease: [number, number, number, number] = [0.32, 0.72, 0, 1];
/** 120 ms — matches `--dur-fast` */
export const durFast = 0.12;
/** 200 ms — matches `--dur` */
export const dur = 0.2;
/** 320 ms — matches `--dur-slow` */
export const durSlow = 0.32;

export const defaultTransition: Transition = { duration: dur, ease: easeOut };
export const slowTransition: Transition = { duration: durSlow, ease: easeOut };

/** Fade + translate up. For staggered list items. */
export const staggerItem: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: defaultTransition },
  exit: { opacity: 0, y: -4, transition: { duration: durFast, ease } },
};

/** Fade + scale. For single reveals (cards, dialogs). */
export const popIn: Variants = {
  hidden: { opacity: 0, scale: 0.96 },
  show: { opacity: 1, scale: 1, transition: defaultTransition },
  exit: { opacity: 0, scale: 0.96, transition: { duration: durFast, ease } },
};

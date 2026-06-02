import type { ReactNode } from "react";
import { ThemeProvider } from "next-themes";
import { Toaster } from "../src/components/ui/sonner.js";
import { TooltipProvider } from "../src/components/ui/tooltip.js";
import "../src/styles.css";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" disableTransitionOnChange>
      <TooltipProvider>
        {children}
        <Toaster />
      </TooltipProvider>
    </ThemeProvider>
  );
}

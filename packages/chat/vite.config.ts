import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import { voidPlugin } from "void";
import { voidReact } from "@void/react/plugin";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [voidPlugin(), voidReact(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Force a single React instance. The sibling workspace package
      // assistant-adapter ships its own react copy; without this, Vite can load
      // two React module instances across the symlink boundary → "Invalid hook
      // call". dedupe alone doesn't cross the workspace symlink, so we alias the
      // bare specifiers to this package's single copy.
      react: fileURLToPath(new URL("./node_modules/react", import.meta.url)),
      "react-dom": fileURLToPath(
        new URL("./node_modules/react-dom", import.meta.url),
      ),
    },
    dedupe: ["react", "react-dom"],
  },
  server: {
    port: 5174,
    strictPort: true,
  },
});

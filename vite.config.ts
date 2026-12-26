import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// 开发用的页面放在 src/ui/，最外层只留打包好的 走线板.html，免得开错
export default defineConfig({ plugins: [react(), viteSingleFile()], build: { rollupOptions: { input: "src/ui/index.html" } } });

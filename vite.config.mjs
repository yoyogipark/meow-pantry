// 把 src/ 里的新代码打包成一个普通脚本 js/bundle.js，和旧脚本一起按顺序加载。
// 产物要提交进 Git：发布流程会逐个核对线上文件和提交里的文件是否一致，离线缓存也按固定文件名收录。
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  define: { 'process.env.NODE_ENV': JSON.stringify('production') }, // 用 React 的正式版
  build: {
    outDir: 'js',
    emptyOutDir: false, // js/ 里还有旧代码，不能清空
    target: 'es2022',
    lib: { entry: 'src/main.ts', formats: ['iife'], name: 'MeowBundle', fileName: () => 'bundle.js' }
  }
});

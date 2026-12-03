/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-empty-object-type */
// 快速预检专用：*.vue 模块声明为 any，仅用于纯 .ts 文件的类型检查。
// 正式类型检查仍由 vue-tsc（TS5）覆盖 .vue 文件。
//
// 此文件在 typecheck/ 目录下，不在 src/** 内，不会被主 tsconfig 卷入。
declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<{}, {}, any>;
  export default component;
}
declare module '*.css' {}
declare module '*.scss' {}
declare module '*.svg' {
  const src: string;
  export default src;
}

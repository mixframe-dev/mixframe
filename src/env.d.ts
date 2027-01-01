declare const __VERSION__: string;
declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const c: DefineComponent<object, object, unknown>;
  export default c;
}
declare module '*.css?inline' {
  const css: string;
  export default css;
}
declare module '*.woff2?inline' {
  const uri: string;
  export default uri;
}
declare module 'pixi.js/webworker';

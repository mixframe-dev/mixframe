import Product from './Product.vue';
import '@fontsource-variable/instrument-sans/index.css';
import type { Theme } from 'vitepress';
import Base from 'vitepress/theme-without-fonts';
import Downloads from './Downloads.vue';
import Home from './Home.vue';
import Layout from './Layout.vue';
import Sdk from './Sdk.vue';
import './style.css';

export default {
  extends: Base,
  Layout,
  enhanceApp({ app }) {
    app.component('Product', Product).component('Home', Home).component('Sdk', Sdk).component('Downloads', Downloads);
  },
} satisfies Theme;

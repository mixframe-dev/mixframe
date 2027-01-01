/** Hugging Face's client carries code samples and a catalog of example apps for its website. Nothing here uses them, so they stay out of bundled files. */
export const lean = {
  name: 'lean-inference',
  enforce: 'pre',
  load: (id) => (/@huggingface\/inference\/dist\/esm\/snippets\/index\.js$/.test(id) ? 'export {};' : null),
};

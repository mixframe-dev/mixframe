# The assistant

It appears once an `llm` provider is connected, with quick edits that fit the timeline to start from. It can read the scene, run commands, call the API, look at frames, search the library and use your other models.

```js
agent: {
  instructions: 'Titles are always in sentence case.',
  tools: [{ name: 'find_stock', description: 'Search stock footage', parameters: { type: 'object', properties: { query: { type: 'string' } } }, run: ({ query }) => searchStock(query) }],
}
```

Never ship a key to the browser: point the provider at your own server.

## What it can do

Everything a person can: each action in the editor is a [command](./plugins.md) with a name and typed settings, and the assistant uses the same ones. A request is one undo step, however many edits it took. It looks at frames to check its own work, if the model can see pictures.

## Agents from outside

The same tools are there for other programs through the Model Context Protocol. [How to connect them](./plugins.md#outside-agents).

/** Starter plugin: an effect, a command, a panel, an export and a tool for the assistant. */
import { definePlugin } from '@mixframe/sdk';

export default definePlugin({
  name: 'starter',
  version: '1.0.0',
  permissions: ['document', 'effects', 'commands', 'ui', 'files', 'agent'],
  settings: { prefix: { type: 'string', title: 'Shot name prefix', default: 'SH' } },
  setup({ engine, effects, commands, ui, files, agent, settings }) {
    effects.effect({
      id: 'duotone-wash',
      label: 'Wash',
      properties: { amount: { default: 0.6, min: 0, max: 1 }, tint: { r: 1, g: 0.6, b: 0.3, a: 1 } },
      glsl: 'vec4 c = source(uv); float l = dot(c.rgb, vec3(.3, .59, .11)); return vec4(mix(c.rgb, l * tint.rgb * 1.4, amount), c.a);',
    });
    const shots = (): string[] =>
      engine.block
        .findByType('graphic')
        .map(
          (id, i) =>
            `${settings.get('prefix')}${String(i + 1).padStart(3, '0')}  ${engine.block.getName(id) || 'Untitled'}  ${engine.block.getDuration(id).toFixed(2)}s`,
        );
    commands.register({
      id: 'starter.name-shots',
      title: 'Number the shots',
      params: {},
      run: () =>
        engine.block
          .findByType('graphic')
          .forEach((id, i) =>
            engine.block.setName(id, `${settings.get('prefix')}${String(i + 1).padStart(3, '0')}`),
          ),
    });
    ui.panel(
      'starter.shots',
      ({ builder }) => {
        shots().forEach((s, i) => builder.Text(`shot${i}`, { content: s }));
        builder.Button('name', {
          label: 'Number the shots',
          onClick: () => commands.run('starter.name-shots'),
        });
      },
      { dock: { label: 'Shots', icon: 'captions' } },
    );
    files.exporter({
      id: 'shots',
      label: 'Shot list (.txt)',
      run: () => new File([shots().join('\n')], 'shots.txt', { type: 'text/plain' }),
    });
    agent.tool({
      name: 'shot_list',
      description: 'The numbered shot list',
      parameters: { type: 'object', properties: {} },
      run: shots,
    });
  },
});

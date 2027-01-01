import { inspectorKit } from '../../editor/inspector/inspector-kit';
import type { Mixframe } from '../../editor/sdk';
import Fill from './FillTemplate.vue';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

export function templatesInspector(sdk: Mixframe): void {
  const { engine, edits: E } = sdk;
  const B = engine.block;
  const fillable = (id: Id): boolean =>
    kind(id) === 'group' &&
    B.findAllPlaceholders().some((x) => {
      for (let at: Id | null = x; at !== null; at = B.getParent(at)) {
        if (at === id) {
          return true;
        }
      }
      return false;
    });
  const { section, kind } = inspectorKit(sdk);

  section('fields', fillable, (b, id) =>
    b.Section('fields', {
      title: 'Fill in',
      children: () => b.View('fields', { component: Fill, props: { within: id } }),
    }),
  );
  section(
    'template',
    (id) =>
      engine.editor.getRole() === 'Creator' &&
      ['text', 'graphic', 'group', 'audio'].includes(kind(id)) &&
      !fillable(id),
    (b, id) => {
      const T = E.templates;
      const open = T.isOpen(id);
      const links = T.links(id);
      const linked = links.filter((l) => l.variable !== null);
      b.Section('template', {
        title: 'Template',
        collapsed: !open && !linked.length,
        children: () => {
          b.Checkbox('open', {
            inputLabel: 'Others can change this',
            value: open,
            setValue: (v) => {
              if (v) {
                T.open(id);
              } else {
                T.close(id);
              }
            },
          });
          if (open) {
            const parts = T.openings(id);
            b.TextInput('called', {
              inputLabel: 'Called',
              value: B.getName(id),
              placeholder: kind(id) === 'text' ? B.getString(id, 'text/text').slice(0, 30) : 'Picture',
              setValue: (v) => B.setName(id, v),
            });
            for (const p of parts) {
              b.Checkbox(`part.${p.id}`, {
                inputLabel: p.label,
                value: p.open,
                setValue: (v) =>
                  T.open(
                    id,
                    parts.filter((x) => (x.id === p.id ? v : x.open)).map((x) => x.id),
                  ),
              });
            }
          }
          b.Section('links', {
            title: 'Follow a variable',
            collapsed: !linked.length,
            children: () => {
              for (const l of links) {
                b.Select(`link.${l.property}`, {
                  inputLabel: l.label,
                  value: l.variable ?? '',
                  values: [
                    { id: '', label: 'Its own value' },
                    ...engine.variable.findAllOfType(l.type as 'Color').map((n) => ({ id: n, label: n })),
                    { id: '+', label: 'New variable…' },
                  ],
                  setValue: (v) => {
                    if (v === '') {
                      B.removeVariableBinding(l.block, l.property);
                      return;
                    }
                    let name = v as string;
                    if (v === '+') {
                      const stem = l.label.toLowerCase();
                      name = stem;
                      for (let n = 2; engine.variable.has(name); n++) {
                        name = `${stem}${n}`;
                      }
                      const now = E.get(l.block, l.property);
                      if (l.type === 'Image') {
                        engine.variable.setImage(name, String(now));
                      } else if (l.type === 'Typeface') {
                        engine.variable.setTypeface(name, now as never);
                      } else {
                        engine.variable.setAny(name, now);
                      }
                    }
                    B.setVariableBinding(l.block, l.property, name);
                  },
                });
              }
            },
          });
        },
      });
    },
  );
}
